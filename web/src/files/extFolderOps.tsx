import { useRef, useState } from 'react'
import { api } from '../api'
import { useApp } from '../App'
import { t } from '../i18n'
import { askConfirm } from '../shell/context'
import { useFileClip } from './clip'
import { inside, nameOf, parentOf, pickTitle } from './common'
import { type Choice, NameDialog, useConflict } from './Dialogs'
import { extMoveCopy, putIntoExt } from './ExternalView'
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
export function useExtFolderOps(mount: string, on: { moved?: (from: string, to: string | null) => void; changed?: () => void; created?: (path: string) => void }) {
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
        return
      }
      const to = join(parentOf(a.path), n)
      if (to === a.path) return
      await api.post('/api/files/external/move', { mount, from: a.path, to })
      done([[a.path, to]])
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
    } catch (e) { fail(e) } finally { setBusy(false); done(moves) }
  }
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
    } catch (e) { fail(e) } finally { setBusy(false); done(moves) }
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
      const c = await conflict.resolve(nameOf(p), false, taken.size > 1)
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
  return { mkdir, rename, remove, toClip, paste, pick, uploadModes, conflict, busy, clip, ui }
}

