// [feature:filecmds]
/**
 * Datei- und Ordnerbefehle für einen externen Ordner und die Ablage von dmOffice Desktop (Kennung filecmds): was der Ort kann (Caps),
 * Ausführen eines Befehls (run) und die Dialoge, die nur hier gebraucht werden (Eigenschaften, Auswahl nach Muster, Sammelumbenennung,
 * neue Textdatei). Neuer Ordner, Umbenennen, Löschen, Zwischenablage und Verschieben/Kopieren nach … kommen aus useExtFolderOps.
 */
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MessageBar, MessageBarBody, Spinner, Text, tokens } from '@fluentui/react-components'
import { useEffect, useRef, useState } from 'react'
import { api, fmtSize, q } from '../api'
import { useApp } from '../App'
import { locale, t } from '../i18n'
import { type At, ContextMenu } from '../shell/context'
import { BulkRename } from './BulkRename'
import { sendFiles } from './chunked'
import { type Item, nameOf, parentOf } from './common'
import { fmtStamp } from '../shell/hooks'
import { copyText } from './Dialogs'
import { availFor, type Avail, type Caps, type CmdEntry, type CmdId, freeName, layout, type Where } from './fileCmds'
import type { ExternalMount } from './ExternalView'
import { useExtFolderOps } from './extFolderOps'
import { CmdItems } from './useFileCmds'
import { movable, pathLock } from './pathLock'

const join = (a: string, b: string) => (a ? a + '/' + b : b)
type Ops = ReturnType<typeof useExtFolderOps>

/** Schritt für Rückgängig an den Dateibereich (gemeinsamer Speicher von „Meine Dateien“) */
export type UndoPush = (label: string, run: () => Promise<void>) => void

/** Muster wie im Explorer: * beliebig viele Zeichen, ? eines; mehrere mit ; , oder Leerzeichen getrennt */
export function patternTest(value: string): ((name: string) => boolean) | null {
  const parts = value.split(/[;,\s]+/).filter(Boolean)
  if (!parts.length) return null
  const res = parts.map(x => new RegExp('^' + x.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'))
  return name => res.some(r => r.test(name))
}

/** Was ein externer Ordner kann. */
export function extCaps(m: ExternalMount, o: { readOnly: boolean; table: boolean;
  newTab: boolean; undo: boolean; view: (e: CmdEntry) => boolean; path?: string }): Caps {
  const lock = pathLock(m.id)
  // Geöffneter Ordner nimmt nichts auf („[DMS]“): der Server meldet ihn schreibgeschützt, die Ablage selbst bleibt beschreibbar (Kopieren nach)
  const closedHere = !!lock && o.path !== undefined && lock.closed(o.path)
  return {
    write: !o.readOnly || (closedHere && !m.readOnly), closedHere, uploadDir: o.table, newText: true, newTab: o.newTab, zip: true,
    // Eigenschaften zählen rekursiv: nur bei Ordnern auf dem Server, entfernte Speicher wären zu langsam
    props: m.kind === 'folder', copyPath: true, bulkRename: o.table, details: false, undo: o.undo,
    selectPattern: o.table, view: o.view,
    // Feste Ordner (pathLock.ts, Ablage von dmOffice Desktop)
    ...(lock ? { fixed: (e: CmdEntry) => lock.fixed(e.path), closed: (e: CmdEntry) => lock.closed(e.path) } : {}),
  }
}

/** Pfad kopieren: Pfad im externen Ordner, mit Namen des Ordners davor */
const pathText = (m: ExternalMount, p: string) => '/' + (p ? join(m.name, p) : m.name)


/** Ausführen im Namen der Liste bzw. des Ordnerbaums */
export interface ExtCmdHost {
  mount: ExternalMount
  /** Geöffneter Ordner ('' = Wurzel) */
  path: string
  readOnly: boolean
  /** Kennung exttable: Vorschau, Ordner hochladen, Muster, Sammelumbenennung */
  table: boolean
  /** Einträge des geöffneten Ordners (volle Pfade); leer im Ordnerbaum */
  entries: CmdEntry[]
  selectedPaths: string[]
  select?: (paths: string[]) => void
  openEntry: (e: CmdEntry) => void
  openFolder: (p: string) => void
  newTab?: (p: string) => void
  uploadFiles?: () => void
  uploadDir?: () => void
  refresh: () => void
  undo?: { push: UndoPush; run: () => void; any: boolean }
  view: (e: CmdEntry) => boolean
}

export function useExtCmds(ops: Ops, h: ExtCmdHost) {
  const { fail, notify } = useApp()
  const [propsFor, setPropsFor] = useState<string | null>(null)
  const [pattern, setPattern] = useState<{ add: boolean; value: string } | null>(null)
  const [bulk, setBulk] = useState<CmdEntry[] | null>(null)
  const [newText, setNewText] = useState<{ dir: string; initial: string } | null>(null)
  const [busy] = useState(false)
  const mount = h.mount.id
  const caps = extCaps(h.mount, { readOnly: h.readOnly, table: h.table,
    newTab: !!h.newTab, undo: !!h.undo, view: h.view, path: h.path })

  /** Verfügbarkeit an einem Ort; targets: angeklickte bzw. markierte Einträge, curDir: Menüband ohne Markierung wirkt auf den Ordner */
  const avail = (where: Where, targets: CmdEntry[], curDir = false): Avail => {
    const a = availFor(where, caps, {
      targets, curDir, clip: !!ops.clip, busy: busy || ops.busy, undoable: !!h.undo?.any,
      any: h.entries.length > 0, anySelected: h.selectedPaths.length > 0,
    })
    return a
  }

  const download = (l: CmdEntry[]) => {
    const files = l.filter(x => !x.isDir)
    if (l.length === 1 && files.length === 1) {
      const a = document.createElement('a')
      a.href = '/api/files/external/download?' + q({ mount, path: files[0].path }); a.download = files[0].name; a.click()
      return
    }
    zip(l)
  }
  /** Als ZIP herunterladen: Formular, damit der Browser den Strom selbst speichert (große Ordner) */
  const zip = (l: CmdEntry[]) => {
    if (!l.length) return
    const f = document.createElement('form')
    f.method = 'POST'; f.action = '/api/files/external/zip'; f.style.display = 'none'
    const add = (k: string, v: string) => { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i) }
    add('mount', mount)
    l.forEach(x => add('paths', x.path))
    add('base', parentOf(l[0].path))
    add('name', l.length === 1 ? l[0].name : nameOf(parentOf(l[0].path)) || h.mount.name)
    document.body.appendChild(f); f.submit(); f.remove()
  }
  const lock = pathLock(mount)
  const remove = async (all: CmdEntry[]) => {
    // Feste Einträge bleiben stehen; gezählt wird nur, was wirklich in den Papierkorb kam
    const l = movable(lock, all, x => x.path)
    if (!l.length) return
    await ops.remove(l.map(x => ({ path: x.path, isDir: x.isDir })))
  }
  const openNewText = async (dir: string) => {
    if (lock?.closed(dir)) return
    const base = t('Neues Dokument')
    const names = h.entries.length && dir === h.path ? h.entries.map(e => e.name)
      : await ops.exists(Array.from({ length: 20 }, (_, n) => join(dir, n ? `${base} (${n + 1}).txt` : base + '.txt'))).then(x => x.map(nameOf))
    setNewText({ dir, initial: freeName(base, names, '.txt') })
  }
  const createText = async (dir: string, raw: string) => {
    setNewText(null)
    const name = raw.trim()
    if (!name) return
    const p = join(dir, name)
    try {
      if ((await ops.exists([p])).length) throw new Error(t('„{name}“ gibt es schon.', { name }))
      await sendFiles('/api/files/external/upload?' + q({ mount, path: dir, conflict: 'skip' }), [{ file: new File([], name, { type: 'text/plain' }) }])
      ops.done([])
      h.select?.([p])
      h.undo?.push(t('„{name}“ angelegt', { name }), async () => {
        await api.post('/api/files/external/delete', { mount, paths: [p] }); ops.done([[p, null]])
      })
    } catch (e) { fail(e) }
  }
  const copyPath = async (p: string) => { const s = pathText(h.mount, p); if (await copyText(s)) notify(t('Pfad kopiert'), s) }
  const applyPattern = (add: boolean, value: string) => {
    const test = patternTest(value)
    if (!test || !h.select) return
    const hit = new Set(h.entries.filter(e => test(e.name)).map(e => e.path))
    const cur = h.selectedPaths
    h.select(add ? [...new Set([...cur, ...hit])] : cur.filter(x => !hit.has(x)))
  }

  /**
   * Befehl ausführen. targets: angeklickte bzw. markierte Einträge; dir: Ordner, in dem Neues entsteht und eingefügt wird
   * (freie Fläche und Menüband: der geöffnete, Ordner im Baum: dieser). Einfügen am angeklickten Ordner (where item) geht in ihn hinein.
   */
  const run = (c: CmdId, targets: CmdEntry[], dir = h.path, where: Where = 'item') => {
    const one = targets.length === 1 ? targets[0] : null
    const paths = targets.map(x => x.path)
    switch (c) {
      case 'open': if (one) { if (one.isDir) h.openFolder(one.path); else h.openEntry(one) } return
      case 'newTab': if (one) h.newTab?.(one.path); return
      case 'mkdir': ops.mkdir(dir); return
      case 'newText': void openNewText(dir); return
      case 'newMd': return
      case 'uploadFiles': h.uploadFiles?.(); return
      case 'uploadDir': h.uploadDir?.(); return
      case 'rename': case 'bulkRename': {
        // Feste Einträge bleiben beim Umbenennen außen vor
        const l = movable(lock, targets, x => x.path)
        if (l.length > 1 && (c === 'bulkRename' || caps.bulkRename)) setBulk(l); else if (l.length === 1) ops.rename(l[0].path)
        return
      }
      case 'download': download(targets); return
      case 'zip': zip(targets); return
      case 'cut': ops.toClip(paths, true); return
      case 'copy': ops.toClip(paths, false); return
      case 'paste': void ops.paste(where === 'item' && one?.isDir ? one.path : dir); return
      case 'copyPath': void copyPath(one ? one.path : dir); return
      case 'moveTo': ops.pick(paths, 'move'); return
      case 'copyTo': ops.pick(paths, 'copy'); return
      case 'props': setPropsFor(one?.isDir ? one.path : dir); return
      case 'details': return
      case 'selectAll': h.select?.(h.entries.map(e => e.path)); return
      case 'selectAdd': setPattern({ add: true, value: '*' }); return
      case 'selectSub': setPattern({ add: false, value: '*' }); return
      case 'selectInvert': h.select?.(h.entries.map(e => e.path).filter(p => !h.selectedPaths.includes(p))); return
      case 'undo': h.undo?.run(); return
      case 'refresh': h.refresh(); return
      case 'remove': void remove(targets); return
    }
  }

  const bulkItems = (l: CmdEntry[]): Item[] => l.map(e => ({ path: e.path, name: e.name, isDir: e.isDir, size: 0, mime: null, modified: '' }))
  const ui = <>
    {ops.ui}
    {propsFor !== null && <ExtProps mount={h.mount} path={propsFor} onClose={() => setPropsFor(null)} />}
    {newText && <TextNameDialog initial={newText.initial} onDone={n => createText(newText.dir, n)} onClose={() => setNewText(null)} />}
    {bulk && <BulkRename items={bulkItems(bulk)} dir={parentOf(bulk[0].path)} siblings={h.entries.map(e => e.name)} onClose={() => setBulk(null)}
      move={(from, to) => api.post('/api/files/external/move', { mount, from, to })}
      onDone={moves => {
        setBulk(null)
        ops.done(moves.map(m => [m.from, m.to]))
        h.select?.(moves.map(m => m.to))
        h.undo?.push(t('{n} umbenannt', { n: moves.length }), async () => {
          for (const m of [...moves].reverse()) await api.post('/api/files/external/move', { mount, from: m.to, to: m.from })
          ops.done(moves.map(m => [m.to, m.from]))
        })
      }} />}
    {pattern && <PatternDialog add={pattern.add} value={pattern.value} onChange={v => setPattern({ ...pattern, value: v })}
      onDone={() => { applyPattern(pattern.add, pattern.value); setPattern(null) }} onClose={() => setPattern(null)} />}
  </>
  return { caps, avail, run, ui, busy: busy || ops.busy, dialog: !!(propsFor !== null || pattern || bulk || newText) }
}

function TextNameDialog({ initial, onDone, onClose }: { initial: string; onDone: (name: string) => void; onClose: () => void }) {
  const [v, setV] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  // Nur den Namen markieren, die Endung bleibt stehen
  useEffect(() => { const i = v.lastIndexOf('.'); ref.current?.setSelectionRange(0, i > 0 ? i : v.length) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={{ maxWidth: 420 }}>
      <DialogBody>
        <DialogTitle>{t('Neue Textdatei')}</DialogTitle>
        <DialogContent>
          <Field label={t('Name')}><Input ref={ref} autoFocus value={v} onChange={(_, d) => setV(d.value)} onKeyDown={e => { if (e.key === 'Enter') onDone(v) }} /></Field>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" disabled={!v.trim()} onClick={() => onDone(v)}>{t('Anlegen')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Auswahl nach Muster erweitern bzw. verkleinern (wie in „Meine Dateien“) */
function PatternDialog({ add, value, onChange, onDone, onClose }: { add: boolean; value: string; onChange: (v: string) => void; onDone: () => void; onClose: () => void }) {
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={{ maxWidth: 400 }}>
      <DialogBody>
        <DialogTitle>{add ? t('Auswahl erweitern') : t('Auswahl verkleinern')}</DialogTitle>
        <DialogContent>
          <Field label={t('Muster')} hint={t('* steht für beliebig viele Zeichen, ? für eines. Mehrere Muster mit Semikolon trennen, z. B. *.pdf;*.docx')}>
            <Input autoFocus value={value} onChange={(_, d) => onChange(d.value)} onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === 'Enter') onDone() }} />
          </Field>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Abbrechen')}</Button>
          <Button appearance="primary" onClick={onDone}>{add ? t('Auswählen') : t('Abwählen')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Eigenschaften eines Ordners in einem externen Ordner: Anzahl, Größe, letzte Änderung darin */
function ExtProps({ mount, path, onClose }: { mount: ExternalMount; path: string; onClose: () => void }) {
  const { fail } = useApp()
  const [p, setP] = useState<{ files: number; folders: number; bytes: number; modified: string | null; partial: boolean } | null>(null)
  useEffect(() => { api.get<NonNullable<typeof p>>('/api/files/external/props?' + q({ mount: mount.id, path })).then(setP).catch(e => { fail(e); onClose() }) }, [mount.id, path]) // eslint-disable-line react-hooks/exhaustive-deps
  const row = (label: string, value: string) => <><Text style={{ color: tokens.colorNeutralForeground3 }}>{label}</Text><Text style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{value}</Text></>
  return <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose() }}>
    <DialogSurface style={{ maxWidth: 440 }}>
      <DialogBody>
        <DialogTitle>{t('Eigenschaften von „{name}“', { name: path ? nameOf(path) : mount.name })}</DialogTitle>
        <DialogContent>
          {!p ? <Spinner size="small" /> : <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '6px 16px' }}>
              {row(t('Ort'), pathText(mount, path))}
              {row(t('Inhalt'), [p.files === 1 ? t('1 Datei') : t('{n} Dateien', { n: p.files.toLocaleString(locale) }), p.folders === 1 ? t('1 Ordner') : t('{n} Ordner', { n: p.folders.toLocaleString(locale) })].join(', '))}
              {row(t('Größe'), fmtSize(p.bytes) + (p.bytes >= 1024 ? ` (${p.bytes.toLocaleString(locale)} Bytes)` : ''))}
              {row(t('Zuletzt geändert darin'), fmtStamp(p.modified) || '–')}
            </div>
            {p.partial && <MessageBar intent="info"><MessageBarBody>{t('Der Ordner ist sehr groß. Die Angaben beziehen sich nur auf den Teil, der in der verfügbaren Zeit gezählt wurde.')}</MessageBarBody></MessageBar>}
          </div>}
        </DialogContent>
        <DialogActions><Button appearance="primary" onClick={onClose}>{t('Schließen')}</Button></DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/**
 * Rechtsklick auf einen Ordner im Ordnerbaum eines externen Ordners bzw. der Ablage von dmOffice Desktop: dieselben Befehle in derselben
 * Reihenfolge wie überall (fileCmds.ts, Ort folder).
 */
export function ExtFolderCmdMenu({ req, onOpen, onNewTab,
  undo, onMoved, onChanged }: {
  req: { mount: ExternalMount; path: string; at: At; n: number }
  onMoved: (from: string, to: string | null) => void
  onOpen: (path: string) => void
  onNewTab?: (path: string) => void
  undo?: { push: UndoPush; run: () => void; any: boolean }
  onChanged: () => void
}) {
  const [at, setAt] = useState<At | null>(req.at)
  useEffect(() => setAt(req.at), [req.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const f = req.path
  const ops = useExtFolderOps(req.mount.id, { moved: onMoved, changed: onChanged, undo: undo?.push })
  const cmds = useExtCmds(ops, {
    mount: req.mount, path: f, readOnly: req.mount.readOnly, table: false,
    entries: [], selectedPaths: [],
    openEntry: () => {}, openFolder: onOpen, newTab: onNewTab, refresh: onChanged, undo, view: () => false,
  })
  const target: CmdEntry = { path: f, name: nameOf(f) || req.mount.name, isDir: true }
  const rows = layout('folder', cmds.avail('folder', [target]))
  return <>
    <ContextMenu at={at} onClose={() => setAt(null)}>
      <CmdItems rows={rows} where="folder" run={c => cmds.run(c, [target], f, 'folder')} />
    </ContextMenu>
    {cmds.ui}
  </>
}
// [/feature:filecmds]
