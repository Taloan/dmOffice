// [feature:navaccordion]
import { MenuDivider, MenuItem } from '@fluentui/react-components'
import {
  ClipboardPaste20Regular, Copy20Regular, Cut20Regular, Delete20Regular, FolderAdd20Regular, FolderArrowRight20Regular, FolderOpen20Regular, Rename20Regular, TabAdd20Regular,
} from '@fluentui/react-icons'
import { useEffect } from 'react'
// [/feature:navaccordion]
import { useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { askConfirm } from '../shell/context'
import { type At, ContextMenu } from '../shell/context' // [feature:navaccordion]
import { useFileClip } from './clip'
import { inside, nameOf, parentOf, pickTitle } from './common'
import { type Choice, NameDialog, useConflict } from './Dialogs'
import { extMoveCopy, putIntoExt } from './ExternalView'
import { type ExternalMount } from './ExternalView' // [feature:navaccordion]
import { BrowseDialog } from './ImportProfiles'
import { movable, pathLock } from './pathLock'
import { useTransfer } from './TransferDialog'

const join = (a: string, b: string) => (a ? a + '/' + b : b)

/**
 * Befehle für Einträge eines externen Ordners, über volle Pfade: Neuer Ordner, Umbenennen,
 * Löschen, Ausschneiden/Kopieren, Einfügen, Verschieben/Kopieren nach … samt Dialogen. Genutzt von der Liste (ExternalView) und vom
 * Ordnerbaum der Seitenleiste. moved: ein Eintrag hat seinen Pfad geändert (to null: gelöscht); changed: im Ordner hat sich etwas
 * geändert; created: neuer Ordner angelegt. Namensgleichheit beim Verschieben, Kopieren und Einfügen fragt nach (conflict).
 */
// [feature:filecmds]
// undo: Schritt für Rückgängig anmelden (Umbenennen, Verschieben, Neuer Ordner; gemeinsamer Speicher von „Meine Dateien“)
export function useExtFolderOps(mount: string, on: { moved?: (from: string, to: string | null) => void; changed?: () => void; created?: (path: string) => void; undo?: (label: string, run: () => Promise<void>) => void }) {
// [feature:filecmds:else]
// export function useExtFolderOps(mount: string, on: { moved?: (from: string, to: string | null) => void; changed?: () => void; created?: (path: string) => void }) {
// [/feature:filecmds]
  const { fail, notify } = useApp()
  const [clip, setClip] = useFileClip()
  const xfer = useTransfer()
  const conflict = useConflict()
  const [ask, setAsk] = useState<{ kind: 'mkdir'; dir: string; initial: string } | { kind: 'rename'; path: string } | null>(null)
  const [picker, setPicker] = useState<{ mode: 'move' | 'copy'; paths: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const cb = useRef(on)
  cb.current = on
  // Feste Ordner (pathLock.ts): Feste bleiben beim Ändern außen vor, in geschlossene Ordner kommt nichts
  const lock = pathLock(mount)
  const shut = (dir: string) => { if (!lock?.closed(dir)) return false; fail(new Error(t('Dieser Ordner ist schreibgeschützt.'))); return true }
  const done = (moves: [string, string | null][]) => { moves.forEach(([a, b]) => cb.current.moved?.(a, b)); cb.current.changed?.() }
  const exists = async (paths: string[]) => {
    try { return (await api.post<{ existing: string[] }>('/api/files/external/exists', { mount, paths })).existing } catch { return [] }
  }

  /** Neuer Ordner: Vorschlag „Neuer Ordner“, belegt: „Neuer Ordner (2)“ … (wie in „Meine Dateien“) */
  const mkdir = async (dir: string) => {
    if (shut(dir)) return
    const base = t('Neuer Ordner')
    const names = [base, ...Array.from({ length: 49 }, (_, n) => `${base} (${n + 2})`)]
    const taken = new Set(await exists(names.map(n => join(dir, n))))
    setAsk({ kind: 'mkdir', dir, initial: names.find(n => !taken.has(join(dir, n))) ?? base })
  }
  const rename = (path: string) => { if (!lock?.fixed(path)) setAsk({ kind: 'rename', path }) }
  const submit = async (raw: string) => {
    const n = raw.trim(), a = ask
    setAsk(null)
    if (!n || !a) return
    try {
      if (a.kind === 'mkdir') {
        const p = join(a.dir, n)
        if ((await exists([p])).length) throw new Error(t('Ordner gibt es schon'))
        await api.post('/api/files/external/mkdir', { mount, path: p })
        done([])
        cb.current.created?.(p)
        // [feature:filecmds]
        // Rückgängig nur, solange der Ordner leer ist: externe Ordner haben keinen Papierkorb
        cb.current.undo?.(t('Ordner „{name}“ angelegt', { name: n }), async () => {
          const l = await api.get<{ items: unknown[] }>('/api/files/external/list?' + new URLSearchParams({ mount, path: p, fresh: '1' }))
          if (l.items.length) throw new Error(t('Der Ordner „{name}“ ist nicht mehr leer.', { name: n }))
          await api.post('/api/files/external/delete', { mount, paths: [p] })
          done([[p, null]])
        })
        // [/feature:filecmds]
        return
      }
      const to = join(parentOf(a.path), n)
      if (to === a.path) return
      await api.post('/api/files/external/move', { mount, from: a.path, to })
      done([[a.path, to]])
      // [feature:filecmds]
      // Gegenzug ohne Überschreiben: ist der alte Name inzwischen belegt, meldet der Server das
      cb.current.undo?.(t('Umbenannt in „{name}“', { name: n }), async () => { await api.post('/api/files/external/move', { mount, from: to, to: a.path }); done([[to, a.path]]) })
      // [/feature:filecmds]
    } catch (e) { fail(e) }
  }
  /** Löschen: externe Ordner haben keinen Papierkorb - die Rückfrage sagt „endgültig“ */
  const remove = async (all: { path: string; isDir: boolean }[]) => {
    const list = movable(lock, all, x => x.path)
    if (!list.length) return
    const text = list.length > 1 ? t('{n} Elemente endgültig löschen? Das lässt sich nicht rückgängig machen.', { n: list.length })
      : t('„{name}“ endgültig löschen? Das lässt sich nicht rückgängig machen.', { name: nameOf(list[0].path) })
    if (!await askConfirm('', text, t('Endgültig löschen'))) return
    try { await api.post('/api/files/external/delete', { mount, paths: list.map(x => x.path) }); done(list.map(x => [x.path, null])) } catch (e) { fail(e) }
  }
  const toClip = (all: string[], cut: boolean) => {
    const paths = cut ? movable(lock, all, x => x) : all
    if (!paths.length) return
    setClip({ mount, paths, cut })
    notify(cut ? t('{n} ausgeschnitten – mit Einfügen (Strg+V) ablegen', { n: paths.length }) : t('{n} kopiert – mit Einfügen (Strg+V) ablegen', { n: paths.length }), undefined, 'info')
  }
  /** Einfügen: aus demselben externen Ordner direkt, sonst überträgt der Server im Hintergrund */
  const paste = async (target: string) => {
    const c = clip
    if (!c || shut(target)) return
    if (c.cut) setClip(null)
    setBusy(true)
    let moves: [string, string][] = []
    try {
      await putIntoExt(c, mount, target, { start: xfer.start, notify, conflict, moved: m => { moves = m } })
    // [feature:filecmds]
    } catch (e) { fail(e) } finally { setBusy(false); done(moves); if (c.cut) undoMoves(moves) }
    // [feature:filecmds:else]
    // } catch (e) { fail(e) } finally { setBusy(false); done(moves) }
    // [/feature:filecmds]
  }
  // [feature:filecmds]
  /** Verschieben rückgängig: jeden Eintrag zurück an seinen alten Platz, ohne Überschreiben */
  const undoMoves = (moves: [string, string][]) => {
    if (!moves.length) return
    const list = [...moves]
    cb.current.undo?.(list.length === 1 ? t('„{name}“ verschoben', { name: nameOf(list[0][0]) }) : t('{n} verschoben', { n: list.length }), async () => {
      const back: [string, string][] = []
      try { for (const [a, b] of [...list].reverse()) { await api.post('/api/files/external/move', { mount, from: b, to: a }); back.push([b, a]) } } finally { done(back) }
    })
  }
  // [/feature:filecmds]
  const pick = (all: string[], mode: 'move' | 'copy') => {
    const paths = mode === 'move' ? movable(lock, all, x => x) : all
    if (paths.length) setPicker({ mode, paths })
  }
  /** Kein Ziel: geschlossene Ordner, beim Verschieben der Ordner, in dem die Einträge schon liegen, ein Ordner in sich selbst */
  const blocked = (p: { mode: 'move' | 'copy'; paths: string[] }, target: string) =>
    !!lock?.closed(target) || (p.mode === 'move' && p.paths.every(x => parentOf(x) === target)) || p.paths.some(x => inside(x, target))
  /** Verschieben bzw. Kopieren in einen Ordner desselben externen Ordners */
  const transfer = async (target: string) => {
    const p = picker
    setPicker(null)
    if (!p || shut(target)) return
    const list = p.paths.filter(x => p.mode === 'copy' || parentOf(x) !== target)
    if (!list.length) return
    if (list.some(x => inside(x, target))) { fail(new Error(t('Ein Ordner lässt sich nicht in sich selbst verschieben oder kopieren.'))); return }
    setBusy(true)
    let moves: [string, string][] = []
    try {
      const r = await extMoveCopy(mount, list, target, p.mode === 'copy', conflict)
      moves = r.moves
      const sk = r.skipped ? t('{n} übersprungen', { n: r.skipped }) : undefined
      if (r.done) notify(p.mode === 'copy' ? t('{n} kopiert', { n: r.done }) : t('{n} verschoben', { n: r.done }), sk)
      else if (sk) notify(sk, undefined, 'info')
    // [feature:filecmds]
    } catch (e) { fail(e) } finally { setBusy(false); done(moves); if (p.mode === 'move') undoMoves(moves) }
    // [feature:filecmds:else]
    // } catch (e) { fail(e) } finally { setBusy(false); done(moves) }
    // [/feature:filecmds]
  }
  /**
   * Hochladen: belegte Namen vorher erfragen (Ersetzen, Beide behalten, Überspringen; auf Wunsch für alle). Liefert je Pfad die Art
   * für den Server (upload?conflict=…), null: abgebrochen.
   */
  const uploadModes = async (paths: string[]): Promise<Choice[] | null> => {
    const taken = new Set(await exists(paths))
    conflict.start()
    const modes: Choice[] = []
    for (const p of paths) {
      if (!taken.has(p)) { modes.push('rename'); continue }
      const c = await conflict.resolve(nameOf(p), false, taken.size > 1, true)
      if (!c) return null
      modes.push(c)
    }
    return modes
  }
  const ui = <>
    {xfer.dialog}
    {conflict.dialog}
    {picker && <BrowseDialog mount={mount} start={parentOf(picker.paths[0])}
      title={pickTitle(picker.mode === 'move', picker.paths)}
      hide={lock ? x => lock.closed(x) : undefined} blocked={x => blocked(picker, x)}
      onClose={() => setPicker(null)} onPick={transfer} />}
    {ask && <NameDialog key={ask.kind === 'mkdir' ? 'mkdir:' + ask.dir : 'rename:' + ask.path} title={ask.kind === 'mkdir' ? t('Neuer Ordner') : t('Umbenennen')}
      initial={ask.kind === 'mkdir' ? ask.initial : nameOf(ask.path)} onDone={submit} onClose={() => setAsk(null)} />}
  </>
  // [feature:filecmds]
  return { mkdir, rename, remove, toClip, paste, pick, uploadModes, conflict, busy, clip, ui, undoMoves, exists, done }
  // [feature:filecmds:else]
  // return { mkdir, rename, remove, toClip, paste, pick, uploadModes, conflict, busy, clip, ui }
  // [/feature:filecmds]
}

// [feature:navaccordion]
/** Was gerade angeklickt wurde: Ordner (path, '' = Wurzel) eines externen Ordners, Stelle des Rechtsklicks; n zählt die Klicks */
export interface ExtFolderReq { mount: ExternalMount; path: string; at: At; n: number }

/**
 * Rechtsklick auf einen Ordner im Ordnerbaum eines externen Ordners bzw. der Ablage von dmOffice Desktop: dieselben Einträge, Texte
 * und Symbole wie das Ordnermenü von „Meine Dateien“, soweit es sie dort gibt, dazu Ausschneiden, Kopieren und Im Explorer öffnen.
 */
export function ExtFolderMenu({ req, onOpen, onNewTab,
  onMoved, onChanged }: {
  req: ExtFolderReq
  onOpen: (path: string) => void
  /** Ordnerreiter an: „In neuem Tab öffnen“ */
  onNewTab?: (path: string) => void
  onMoved: (from: string, to: string | null) => void
  onChanged: () => void
}) {
  const [at, setAt] = useState<At | null>(req.at)
  useEffect(() => setAt(req.at), [req.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const ops = useExtFolderOps(req.mount.id, { moved: onMoved, changed: onChanged })
  const f = req.path, ro = req.mount.readOnly
  // Feste Ordner (pathLock.ts): fx nicht ändern, shut nichts hinzufügen
  const lock = pathLock(req.mount.id), fx = !!lock?.fixed(f), shut = ro || !!lock?.closed(f)
  return <>
    <ContextMenu at={at} onClose={() => setAt(null)}>
      <MenuItem icon={<FolderOpen20Regular />} onClick={() => onOpen(f)}>{t('Öffnen')}</MenuItem>
      {onNewTab && <MenuItem icon={<TabAdd20Regular />} onClick={() => onNewTab(f)}>{t('In neuem Tab öffnen')}</MenuItem>}
      {!shut && <MenuItem icon={<FolderAdd20Regular />} onClick={() => ops.mkdir(f)}>{t('Neuer Ordner')}</MenuItem>}
      {f && !ro && !fx && <MenuItem icon={<Cut20Regular />} onClick={() => ops.toClip([f], true)}>{t('Ausschneiden')}</MenuItem>}
      {f && <MenuItem icon={<Copy20Regular />} onClick={() => ops.toClip([f], false)}>{t('Kopieren')}</MenuItem>}
      {ops.clip && !shut && <MenuItem icon={<ClipboardPaste20Regular />} onClick={() => ops.paste(f)}>{t('Hier einfügen')}</MenuItem>}
      {f && !ro && <>
        {!fx && <MenuItem icon={<Rename20Regular />} onClick={() => ops.rename(f)}>{t('Umbenennen')}</MenuItem>}
        {!fx && <MenuItem icon={<FolderArrowRight20Regular />} onClick={() => ops.pick([f], 'move')}>{t('Verschieben nach …')}</MenuItem>}
        <MenuItem icon={<Copy20Regular />} onClick={() => ops.pick([f], 'copy')}>{t('Kopieren nach …')}</MenuItem>
        {!fx && <MenuDivider />}
        {!fx && <MenuItem icon={<Delete20Regular />} onClick={() => ops.remove([{ path: f, isDir: true }])}>{t('Löschen')}</MenuItem>}
      </>}
    </ContextMenu>
    {ops.ui}
  </>
}
// [/feature:navaccordion]
