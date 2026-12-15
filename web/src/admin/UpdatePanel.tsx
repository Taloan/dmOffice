import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, MessageBar, MessageBarBody,
  ProgressBar, Select, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text, makeStyles, tokens,
} from '@fluentui/react-components'
import { ArrowClockwise20Regular, Delete20Regular, Eye20Regular, Pause20Regular, Play20Regular, Warning20Regular } from '@fluentui/react-icons'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { RibbonActions, RibbonButton, RibbonDivider, RibbonSlot } from '../shell/Ribbon'
import { api, fmtSize } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { AdminHeading, AdminCards } from './AdminHeading'
import { askConfirm } from '../shell/context'
import { fmtStamp } from '../shell/hooks'
import { useAdminDraft } from './draft' // [feature:savemode]
import { TableFrame } from '../shell/Table'
import { dblOpen } from '../shell/rowOpen'
import { LinkedText } from '../shell/LinkedText'

// Migrations-Assistent: was an Datenaenderungen ansteht oder laeuft, mit Platz, Fortschritt und den Schaltern
// "Jetzt starten", "Pausieren", "Sicherung ansehen". Gleiche Daten wie GET /api/admin/update (UpdateCenter.Describe).

interface Step { version: number; title: string; heavy: boolean }
interface Plan {
  userId: string; login: string; from: number; to: number; pending: boolean
  state: 'current' | 'ready' | 'running' | 'consent' | 'space' | 'backup-space' | 'error'
  message?: string | null; steps: Step[]; dbBytes: number; migrationBytes: number; backupBytes: number; backupExists: boolean
  willBackup: boolean; contentBytes: number; needsConsent: boolean; freeBytes: number | null; missingBytes: number
  backupMissingBytes: number; etaSeconds: number
}
interface Act { state: string; done?: number | null; total?: number | null; detail?: string | null; error?: string | null }
interface BlobReport { state: 'idle' | 'ready' | 'running' | 'consent' | 'space' | 'paused'; pending: number; bytes: number; freeBytes: number | null; missingBytes: number; etaSeconds: number }
interface BackupUser { id: string; login: string; schema: number; to: number; bytes: number; created: string }
interface Backup { name: string; created: string; appVersion: string; bytes: number; path: string; users: BackupUser[] }
export interface UpdateInfo {
  version: string; schema: number; dataDir: string; blobDir: string; freeData: number | null; freeBlobs: number | null; reserve: number
  keepDays: number; paused: boolean; approved: { migration: boolean; blobs: boolean; withoutBackup: boolean }; attention: boolean
  users: { plan: Plan; activity: Act | null; backupActivity: Act | null }[]
  blobs: { userId: string; login: string; report: BlobReport | null; activity: Act | null }[]
  backups: Backup[]; backupBytes: number
}

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '860px' },
  card: {
    display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 14px', borderRadius: tokens.borderRadiusLarge,
    border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1,
  },
  head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  nums: { display: 'flex', gap: '16px', flexWrap: 'wrap', color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
  buttons: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  steps: { margin: 0, paddingLeft: '18px', fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground2 },
  tableWrap: { overflowX: 'auto' },
})

export const minutes = (sec: number) =>
  sec < 60 ? t('unter einer Minute') : sec < 3600 ? t('etwa {n} Minuten', { n: Math.round(sec / 60) }) : t('etwa {n} Stunden', { n: Math.round(sec / 360) / 10 })

const stateBadge = (state: string) => {
  switch (state) {
    case 'running': return <Badge color="brand">{t('läuft')}</Badge>
    case 'ready': return <Badge color="informative">{t('startet gleich')}</Badge>
    case 'consent': return <Badge color="warning">{t('wartet auf „Jetzt starten“')}</Badge>
    case 'space': return <Badge color="danger">{t('zu wenig Platz')}</Badge>
    case 'backup-space': return <Badge color="warning">{t('Platz für die Sicherung fehlt')}</Badge>
    case 'error': return <Badge color="danger">{t('fehlgeschlagen')}</Badge>
    case 'paused': return <Badge color="warning">{t('pausiert')}</Badge>
    default: return <Badge color="success">{t('aktuell')}</Badge>
  }
}

/** Stand laden und regelmaessig nachfragen - schneller, solange etwas laeuft oder wartet. */
export function useUpdateInfo(): [UpdateInfo | null, () => void, (i: UpdateInfo) => void] {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const load = useCallback(() => {
    api.get<UpdateInfo>('/api/admin/update/').then(setInfo).catch(() => {})
  }, [])
  useEffect(() => {
    load()
    return () => clearInterval(timer.current)
  }, [load])
  const busy = !!info && (info.attention || info.users.some(u => u.plan.state === 'running') || info.blobs.some(b => b.report && b.report.state !== 'idle'))
  useEffect(() => {
    clearInterval(timer.current)
    timer.current = window.setInterval(load, busy ? 3000 : 15000)
    return () => clearInterval(timer.current)
  }, [busy, load])
  return [info, load, setInfo]
}

export function UpdatePanel({ gate = false }: { gate?: boolean }) {
  const s = useStyles()
  const { fail, notify } = useApp()
  const [info, , setInfo] = useUpdateInfo()
  const [viewing, setViewing] = useState<Backup | null>(null)
  // In der Verwaltung mit Menüband stehen die Aktionen dort; auf der Sperrseite (gate) gibt es kein Menüband
  const inRibbon = useContext(RibbonSlot) != null
  const [selBackup, setSelBackup] = useState<string | null>(null)
  const [confirmNoBackup, setConfirmNoBackup] = useState(false)
  // [feature:savemode]
  // Kennung savemode: Aufbewahrung erst mit „Speichern“ im Menüband; kürzer heißt, ältere Sicherungen verschwinden
  const keep = useAdminDraft(info?.keepDays ?? 0, async keepDays => {
    try { setInfo(await api.put('/api/admin/update/settings', { keepDays })); return true } catch (e) { fail(e); return false }
  }, async (from, to) => to === 0 || (from !== 0 && to >= from) || await askConfirm(t('Aufbewahrung verkürzen?'),
    t('Sicherungen, die älter als {n} Tage sind, löscht dmOffice danach.', { n: to }), t('Verkürzen')))
  // [/feature:savemode]

  if (!info) return <Spinner />

  const call = async (fn: () => Promise<UpdateInfo>, done?: string) => {
    try { setInfo(await fn()); if (done) notify(done) } catch (e) { fail(e) }
  }
  const start = (withoutBackup = false) => call(() => api.post('/api/admin/update/start', { withoutBackup, confirmWithoutBackup: withoutBackup }), t('Gestartet'))
  const pause = (paused: boolean) => call(() => api.post('/api/admin/update/pause', { paused }))
  const recheck = () => call(() => api.post('/api/admin/update/recheck'), t('Wird geprüft'))
  const setKeep = (keepDays: number) => call(() => api.put('/api/admin/update/settings', { keepDays }), t('Gespeichert'))
  const removeBackup = async (b: Backup) => {
    if (!await askConfirm('', t('Sicherung „{name}“ ({size}) endgültig löschen?', { name: b.name, size: fmtSize(b.bytes) }))) return
    await call(() => api.del(`/api/admin/update/backups/${encodeURIComponent(b.name)}`))
  }

  const pendingUsers = info.users.filter(u => u.plan.pending)
  const blobsOpen = info.blobs.filter(b => b.report && b.report.state !== 'idle')
  const anyNoBackup = pendingUsers.some(u => u.plan.state === 'backup-space')
  const anyConsent = pendingUsers.some(u => u.plan.state === 'consent') || blobsOpen.some(b => b.report!.state === 'consent')
  // „Startet gleich“ wartet nur, bis der laufende Umbau fertig ist - dafür braucht es kein „Jetzt starten“
  const canStart = anyConsent || (pendingUsers.some(u => u.plan.state === 'ready') && !pendingUsers.some(u => u.plan.state === 'running'))
  const anyBlobRunning = blobsOpen.some(b => b.report!.state === 'running' || b.activity?.state === 'running')
  const nothing = pendingUsers.length === 0 && blobsOpen.length === 0
  const pickedBackup = info.backups.find(b => b.name === selBackup) ?? null

  const intro = t('Bei einer neuen Version bringt dmOffice die Daten selbst auf den neuen Stand. Vorher prüft es den freien Platz und sichert die Datenbanken; reicht der Platz nicht, wird nichts verändert, und hier steht, was fehlt. Große Umbauten starten erst nach „Jetzt starten“.')
  return (
    <AdminCards className={s.root}>
      {gate ? <Text>{intro}</Text> : <AdminHeading first hint={intro}>{t('Updates und Datenänderungen')}</AdminHeading>}
      <div className={s.nums}>
        <span>{t('Version {v}, Datenstand {n}', { v: info.version, n: info.schema })}</span>
        <span>{t('Frei im Datenordner: {size}', { size: info.freeData != null ? fmtSize(info.freeData) : '?' })}</span>
        {info.blobDir !== info.dataDir && info.freeBlobs != null && <span>{t('Frei bei den Dateiinhalten: {size}', { size: fmtSize(info.freeBlobs) })}</span>}
        <span>{t('Reserve: {size}', { size: fmtSize(info.reserve) })}</span>
      </div>

      {nothing && <MessageBar intent="success"><MessageBarBody>{t('Alle Daten sind auf dem neuesten Stand, es steht nichts an.')}</MessageBarBody></MessageBar>}

      {pendingUsers.map(({ plan, activity, backupActivity }) => (
        <div key={plan.userId} className={`${s.card} dm-card dm-card-box dm-card-own`}>
          <div className={s.head}>
            <Text weight="semibold">{plan.login}</Text>
            {stateBadge(plan.state)}
            <span className={s.muted}>{t('Datenstand {from} → {to}', { from: plan.from, to: plan.to })}</span>
          </div>
          <ul className={s.steps}>
            {plan.steps.map(st => (
              <li key={st.version}>{t(st.title)}{st.heavy ? ' – ' + t('schreibt viele Daten um') : ''}</li>
            ))}
          </ul>
          <div className={s.nums}>
            <span>{t('Datenbank: {size}', { size: fmtSize(plan.dbBytes) })}</span>
            <span>{t('Platz für den Umbau: {size}', { size: fmtSize(plan.migrationBytes + info.reserve) })}</span>
            <span>{plan.backupExists ? t('Sicherung vorhanden') : plan.willBackup ? t('Sicherung: {size}', { size: fmtSize(plan.backupBytes) }) : t('ohne Sicherung')}</span>
            {plan.freeBytes != null && <span>{t('Frei: {size}', { size: fmtSize(plan.freeBytes) })}</span>}
            <span>{t('Dauer: {eta}', { eta: minutes(plan.etaSeconds) })}</span>
          </div>
          {plan.state === 'space' && (
            <MessageBar intent="error"><MessageBarBody>
              {t('Es fehlen etwa {missing} freier Platz. Bis genug Platz frei ist, wird nichts verändert, und dieser Benutzer kann nicht auf seine Daten zugreifen.', { missing: fmtSize(plan.missingBytes) })}
            </MessageBarBody></MessageBar>
          )}
          {plan.state === 'backup-space' && (
            <MessageBar intent="warning"><MessageBarBody>
              {t('Für die Sicherung vor dem Umbau fehlen etwa {missing}. Ohne Sicherung fortzufahren ist möglich; bei einem Fehler hilft dann nur eine eigene Sicherung des Datenordners.', { missing: fmtSize(plan.backupMissingBytes) })}
            </MessageBarBody></MessageBar>
          )}
          {plan.state === 'consent' && (
            <MessageBar intent="warning"><MessageBarBody>
              {t('Dieser Umbau ist groß ({eta}, {size} Platz) und startet nicht von selbst. Der Server läuft währenddessen weiter, dieser Benutzer wartet.', { eta: minutes(plan.etaSeconds), size: fmtSize(plan.migrationBytes) })}
            </MessageBarBody></MessageBar>
          )}
          {plan.state === 'error' && (
            <MessageBar intent="error"><MessageBarBody>
              {t('Die Datenänderung ist gescheitert; die Daten sind unverändert (jeder Schritt gilt ganz oder gar nicht).')}{plan.message ? ' ' + plan.message : ''}
            </MessageBarBody></MessageBar>
          )}
          {plan.state === 'running' && activity && (
            <>
              <ProgressBar value={activity.total ? (activity.done ?? 0) / activity.total : undefined} />
              <Text size={200}>{activity.detail ?? ''}</Text>
            </>
          )}
          {backupActivity?.state === 'running' && <Text size={200}>{t('Sicherung wird angelegt …')}</Text>}
        </div>
      ))}

      {blobsOpen.map(({ userId, login, report, activity }) => report && (
        <div key={userId} className={`${s.card} dm-card dm-card-box dm-card-own`}>
          <div className={s.head}>
            <Text weight="semibold">{login}</Text>
            {stateBadge(activity?.state === 'running' ? 'running' : report.state)}
            <span className={s.muted}>{t('Dateiinhalte aus der Datenbank in eigene Dateien auslagern')}</span>
          </div>
          <div className={s.nums}>
            <span>{t('{n} Einträge, {size}', { n: report.pending, size: fmtSize(report.bytes) })}</span>
            {report.freeBytes != null && <span>{t('Frei: {size}', { size: fmtSize(report.freeBytes) })}</span>}
            <span>{t('Dauer: {eta}', { eta: minutes(report.etaSeconds) })}</span>
          </div>
          {report.state === 'space' && (
            <MessageBar intent="error"><MessageBarBody>
              {t('Es fehlen etwa {missing} Platz für die Dateiinhalte. Nichts wird angefasst, bis genug frei ist; alles bleibt wie bisher in der Datenbank und funktioniert weiter.', { missing: fmtSize(report.missingBytes) })}
            </MessageBarBody></MessageBar>
          )}
          {report.state === 'consent' && (
            <MessageBar intent="warning"><MessageBarBody>
              <LinkedText text={t('Das Auslagern ist groß und startet nicht von selbst. Es löscht nichts: Die alten Inhalte bleiben in der Datenbank, bis sie über [Speicher & Statistik] verdichtet werden. Dafür braucht es dann noch einmal so viel freien Platz.')} href="#/settings/stats" />
            </MessageBarBody></MessageBar>
          )}
          {activity?.state === 'running' && <ProgressBar value={activity.total ? (activity.done ?? 0) / activity.total : undefined} />}
        </div>
      ))}

      {inRibbon && <RibbonActions>
        <RibbonButton primary icon={<Play20Regular />} label={t('Jetzt starten')} disabled={!canStart} onClick={() => start()} />
        {anyNoBackup && <RibbonButton icon={<Warning20Regular />} label={t('Ohne Sicherung fortfahren')} onClick={() => setConfirmNoBackup(true)} />}
        <RibbonButton icon={info.paused ? <Play20Regular /> : <Pause20Regular />} label={info.paused ? t('Fortsetzen') : t('Pausieren')} disabled={!(anyBlobRunning || info.paused)} onClick={() => pause(!info.paused)} />
        <RibbonButton icon={<ArrowClockwise20Regular />} label={t('Erneut prüfen')} onClick={recheck} />
        <RibbonDivider />
        <RibbonButton icon={<Eye20Regular />} label={t('Sicherung ansehen')} disabled={!pickedBackup} onClick={() => pickedBackup && setViewing(pickedBackup)} />
        <RibbonButton icon={<Delete20Regular />} label={t('Sicherung löschen')} disabled={!pickedBackup} onClick={() => pickedBackup && removeBackup(pickedBackup)} />
      </RibbonActions>}
      {!inRibbon && (!nothing || info.paused) && (
        <div className={s.buttons}>
          {canStart && <Button appearance="primary" onClick={() => start()}>{t('Jetzt starten')}</Button>}
          {anyNoBackup && <Button onClick={() => setConfirmNoBackup(true)}>{t('Ohne Sicherung fortfahren')}</Button>}
          {(anyBlobRunning || info.paused) && (
            <Button onClick={() => pause(!info.paused)}>{info.paused ? t('Fortsetzen') : t('Pausieren')}</Button>
          )}
          <Button appearance="subtle" onClick={recheck}>{t('Erneut prüfen')}</Button>
        </div>
      )}
      {info.paused && <MessageBar intent="info"><MessageBarBody>{t('Pausiert: Die Auslagerung hält nach der laufenden Portion an und macht mit „Fortsetzen“ weiter.')}</MessageBarBody></MessageBar>}

      {!gate && (
        <>
          <AdminHeading>{t('Sicherungen vor Datenänderungen')}</AdminHeading>
          <Text size={200} className={s.muted}>
            {t('Vor jedem Umbau legt dmOffice von jeder Benutzerdatenbank eine verschlüsselte Kopie an (samt Benutzerliste, Einstellungen, Freigaben und Schlüsseln) – aber nur, wenn der Platz reicht. Die Dateiinhalte (Blob-Dateien) werden nicht mitgesichert: Das Auslagern löscht nichts, die alten Inhalte bleiben in der Datenbank – und damit in dieser Sicherung –, bis du ausdrücklich verdichtest. Die Sicherungen zählen zum belegten Platz: {size}.', { size: fmtSize(info.backupBytes) })}
          </Text>
          <div className={s.head}>
            <Text>{t('Aufbewahren')}</Text>
            {/* [feature:savemode] */}
            <Select value={String(keep.on ? keep.value : info.keepDays)} onChange={(_, d) => keep.on ? keep.set(Number(d.value)) : setKeep(Number(d.value))}>
            {/* [feature:savemode:else] */}
            {/* <Select value={String(info.keepDays)} onChange={(_, d) => setKeep(Number(d.value))}> */}
            {/* [/feature:savemode] */}
              {[...new Set([3, 7, 14, 30, 60, 90, info.keepDays])].sort((a, b) => a - b).map(v => <option key={v} value={String(v)}>{t('{n} Tage', { n: v })}</option>)}
              <option value="0">{t('nie löschen')}</option>
            </Select>
            <Text size={200} className={s.muted}>{t('Danach räumt dmOffice sie selbst weg.')}</Text>
          </div>
            <TableFrame className={s.tableWrap} empty={info.backups.length === 0 && t('Keine Sicherungen vorhanden.')}>
              <Table size="small">
                <TableHeader><TableRow>
                  <TableHeaderCell>{t('Sicherung')}</TableHeaderCell>
                  <TableHeaderCell>{t('Angelegt')}</TableHeaderCell>
                  <TableHeaderCell>{t('Benutzer')}</TableHeaderCell>
                  <TableHeaderCell>{t('Größe')}</TableHeaderCell>
                  {!inRibbon && <TableHeaderCell />}
                </TableRow></TableHeader>
                <TableBody>
                  {info.backups.map(b => (
                    <TableRow key={b.name} aria-selected={inRibbon ? selBackup === b.name : undefined}
                      onClick={inRibbon ? () => setSelBackup(b.name) : undefined} {...dblOpen(() => setViewing(b))}
                      style={inRibbon ? { cursor: 'default', background: selBackup === b.name ? tokens.colorNeutralBackground1Selected : undefined } : undefined}>
                      <TableCell>{b.name}</TableCell>
                      <TableCell>{fmtStamp(b.created)}</TableCell>
                      <TableCell>{b.users.map(u => u.login).join(', ')}</TableCell>
                      <TableCell>{fmtSize(b.bytes)}</TableCell>
                      {!inRibbon && <TableCell>
                        <Button size="small" onClick={() => setViewing(b)}>{t('Sicherung ansehen')}</Button>{' '}
                        <Button size="small" appearance="subtle" onClick={() => removeBackup(b)}>{t('Löschen')}</Button>
                      </TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableFrame>
        </>
      )}

      {viewing && (
        <Dialog open onOpenChange={(_, d) => !d.open && setViewing(null)}>
          <DialogSurface style={{ maxWidth: 640 }}>
            <DialogBody>
              <DialogTitle>{t('Sicherung {name}', { name: viewing.name })}</DialogTitle>
              <DialogContent>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <Text>{t('Ordner: {path}', { path: viewing.path })}</Text>
                  <Text>{t('Angelegt mit Version {v} am {date}, {size}.', { v: viewing.appVersion || '?', date: fmtStamp(viewing.created), size: fmtSize(viewing.bytes) })}</Text>
                  <ul className={s.steps}>
                    {viewing.users.map(u => <li key={u.id}>{t('{login}: Datenbank im Stand {schema} ({size})', { login: u.login, schema: u.schema, size: fmtSize(u.bytes) })}</li>)}
                    <li>{t('users.json, server.json, shares.json, Hauptschlüssel und keys/ (soweit vorhanden)')}</li>
                  </ul>
                  <Text weight="semibold">{t('Zurückgehen auf eine frühere Version')}</Text>
                  <ol className={s.steps}>
                    <li>{t('dmOffice stoppen und die Image-Version einstellen, die zur Sicherung passt, z. B. {image}.', { image: 'ghcr.io/taloan/dmoffice:' + (viewing.appVersion || '1.1.0') })}</li>
                    <li>{t('Benutzerdatenbanken wiederherstellen: Alle Dateien users/*.db aus der Sicherung nach {dir}/users/ kopieren. Zuvor die zugehörigen Dateien mit den Endungen -wal und -shm im Zielordner löschen.', { dir: info.dataDir })}</li>
                    <li>{t('Einstellungen und Schlüssel wiederherstellen: Die Dateien users.json, server.json und shares.json sowie, falls vorhanden, master.key und den Ordner keys/ aus der Sicherung nach {dir} zurückkopieren.', { dir: info.dataDir })}</li>
                    <li>{t('dmOffice wieder starten. Der Server befindet sich nun auf dem Stand der Sicherung.')}</li>
                  </ol>
                  <Text>{t('Wichtig: Alle Änderungen seit der Sicherung gehen verloren. Die Blob-Dateien müssen nicht zurückkopiert werden. Nicht mehr benötigte Dateien bereinigt dmOffice automatisch.')}</Text>
                </div>
              </DialogContent>
              <DialogActions><Button appearance="primary" onClick={() => setViewing(null)}>{t('Schließen')}</Button></DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}

      {confirmNoBackup && (
        <Dialog open onOpenChange={(_, d) => !d.open && setConfirmNoBackup(false)}>
          <DialogSurface>
            <DialogBody>
              <DialogTitle>{t('Ohne Sicherung fortfahren?')}</DialogTitle>
              <DialogContent>
                {t('Für die Sicherung reicht der Platz nicht. dmOffice baut die Datenbank trotzdem um – jeder Schritt ist für sich sicher (ganz oder gar nicht), aber wenn etwas Unerwartetes schiefgeht, gibt es keine Kopie von vorher. Hast du den Datenordner selbst gesichert?')}
              </DialogContent>
              <DialogActions>
                <Button onClick={() => setConfirmNoBackup(false)}>{t('Abbrechen')}</Button>
                <Button appearance="primary" onClick={() => { setConfirmNoBackup(false); start(true) }}>{t('Ohne Sicherung fortfahren')}</Button>
              </DialogActions>
            </DialogBody>
          </DialogSurface>
        </Dialog>
      )}
    </AdminCards>
  )
}

/** Wartet die Datenbank des angemeldeten Benutzers? Dann zeigt die Oberflaeche statt der Programme den Assistenten. */
export interface UpdateState {
  isAdmin: boolean
  mine: { pending: boolean; state: string; from: number; to: number; missingBytes: number; backupMissingBytes: number; needsConsent: boolean }
  attention: boolean
  progress?: { done: number | null; total: number | null; detail: string | null; started: string | null } | null // [feature:migrationprogress]
}

export function UpdateGate({ state }: { state: UpdateState }) {
  const { me } = useApp()
  const s = useStyles()
  return (
    <div style={{ padding: '24px 32px', overflowY: 'auto', height: '100%', boxSizing: 'border-box' }}>
      <div className={s.root}>
        <Text size={700} weight="semibold">{t('Die Daten werden auf den neuen Stand gebracht')}</Text>
        {/* [feature:migrationprogress] */}
        {state.progress && <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <ProgressBar value={state.progress.total ? (state.progress.done ?? 0) / state.progress.total : undefined} thickness="large" />
          <Text>{state.progress.total
            ? t('Schritt {n} von {m}: {title}', { n: (state.progress.done ?? 0) + 1, m: state.progress.total, title: state.progress.detail ? t(state.progress.detail) : '' })
            : state.progress.detail ? t(state.progress.detail) : t('läuft')}</Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>{t('Die Seite öffnet sich von selbst, sobald alles fertig ist.')}</Text>
        </div>}
        {/* [/feature:migrationprogress] */}
        {!me.isAdmin ? (
          <MessageBar intent="info"><MessageBarBody>
            {t('dmOffice wurde aktualisiert und bringt deine Daten gerade auf den neuen Stand. Das dauert oder wartet auf die Verwaltung (Platz, Freigabe). Nichts geht verloren – bitte später wieder öffnen.')}
          </MessageBarBody></MessageBar>
        ) : <UpdatePanel gate />}
      </div>
    </div>
  )
}
