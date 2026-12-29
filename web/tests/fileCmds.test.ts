import assert from 'node:assert/strict'
import { test } from 'node:test'
import { availFor, type Caps, type CmdState, freeName, keyAction, layout, type Row } from '../src/files/fileCmds.ts'

const caps = (over: Partial<Caps> = {}): Caps => ({
  write: true, uploadDir: true, newText: true, newTab: true, zip: true, props: true, copyPath: true, bulkRename: true, details: false,
  undo: true,
  selectPattern: true, view: () => true, ...over,
})
const state = (over: Partial<CmdState> = {}): CmdState => ({ targets: [], clip: false, busy: false, undoable: false, any: true, anySelected: false, ...over })
const file = { path: 'a/b.txt', name: 'b.txt', isDir: false }
const dir = { path: 'a/c', name: 'c', isDir: true }
const cmds = (rows: Row[]) => rows.flatMap(r => 'cmd' in r ? [r.cmd] : 'menu' in r ? r.rows.flatMap(x => 'cmd' in x ? [x.cmd] : []) : [])
const grey = (rows: Row[]) => rows.flatMap(r => 'cmd' in r && !r.enabled ? [r.cmd] : [])

test('Ohne ZIP gibt es keinen ZIP-Eintrag, ohne Eigenschaften keine Eigenschaften', () => {
  const c = caps({ zip: false, props: false })
  for (const w of ['item', 'folder', 'ribbon'] as const) {
    const r = cmds(layout(w, availFor(w, c, state({ targets: [dir] }))))
    assert.ok(!r.includes('zip'), w)
    assert.ok(!r.includes('props'), w)
  }
  assert.ok(cmds(layout('folder', availFor('folder', caps(), state({ targets: [dir] })))).includes('zip'))
})

test('Ohne Auswahl: Umbenennen im Menüband grau, im Menü nicht da', () => {
  const rib = layout('ribbon', availFor('ribbon', caps(), state()))
  assert.ok(grey(rib).includes('rename'))
  assert.ok(grey(rib).includes('remove'))
  assert.equal(cmds(layout('item', availFor('item', caps(), state()))).length, 0)
})

test('Geöffneter Ordner ohne Markierung (ribbonfolder): Umbenennen, Löschen, Ausschneiden, Kopieren, Verschieben aktiv', () => {
  const rib = layout('ribbon', availFor('ribbon', caps(), state({ targets: [dir], curDir: true })))
  for (const c of ['rename', 'remove', 'cut', 'copy', 'moveTo'] as const) assert.ok(cmds(rib).includes(c) && !grey(rib).includes(c), c)
  assert.ok(grey(rib).includes('open'), 'Öffnen bleibt grau, der Ordner ist schon offen')
})

test('Nur lesen: alles Ändernde fehlt, auch im Menüband', () => {
  const c = caps({ write: false })
  const st = state({ targets: [file, dir], clip: true })
  const changing = ['rename', 'bulkRename', 'remove', 'cut', 'paste', 'moveTo', 'copyTo', 'mkdir', 'newText', 'uploadFiles', 'uploadDir']
  for (const w of ['item', 'empty', 'folder', 'ribbon'] as const) {
    const r = cmds(layout(w, availFor(w, c, st)))
    for (const x of changing) assert.ok(!r.includes(x as never), `${w}: ${x}`)
  }
  assert.ok(cmds(layout('item', availFor('item', c, st))).includes('copy'))
  assert.equal(layout('ribbon', availFor('ribbon', c, st)).some(r => 'menu' in r), false, 'ohne Schreiben weder „Neu“ noch „Hochladen“')
})

test('Mehrere markiert: Sammelumbenennung statt Umbenennen, ZIP statt Herunterladen', () => {
  const r = cmds(layout('item', availFor('item', caps(), state({ targets: [file, dir] }))))
  assert.ok(r.includes('bulkRename') && !r.includes('rename'))
  assert.ok(r.includes('zip') && !r.includes('download'))
  const one = cmds(layout('item', availFor('item', caps(), state({ targets: [file] }))))
  assert.ok(one.includes('download') && !one.includes('zip'))
})

test('Striche: nie am Anfang, am Ende oder doppelt; Löschen zuletzt mit Strich davor', () => {
  for (const w of ['item', 'empty', 'folder', 'ribbon'] as const) {
    const rows = layout(w, availFor(w, caps({ write: false }), state({ targets: [file] })))
    assert.ok(!rows.length || !('divider' in rows[0]), w)
    assert.ok(!rows.length || !('divider' in rows[rows.length - 1]), w)
    rows.forEach((r, n) => assert.ok(!('divider' in r && n > 0 && 'divider' in rows[n - 1]), w))
  }
  const rows = layout('item', availFor('item', caps(), state({ targets: [file] })))
  assert.deepEqual(rows.slice(-2), [{ divider: true }, { cmd: 'remove', enabled: true }])
})

test('Plätze für Einträge eines Orts erscheinen nur, wenn er sie füllt', () => {
  const a = availFor('item', caps(), state({ targets: [file] }))
  assert.ok(!layout('item', a).some(r => 'slot' in r))
  const rows = layout('item', a, ['share', 'load'])
  const at = rows.findIndex(r => 'slot' in r && r.slot === 'load')
  assert.ok(at > rows.findIndex(r => 'cmd' in r && r.cmd === 'download'))
  assert.ok(rows.some(r => 'menu' in r && r.menu === 'share'))
})

test('Kontextmenü: Seltenes in Untermenüs, leere Untermenüs fehlen', () => {
  for (const w of ['item', 'folder'] as const) {
    const rows = layout(w, availFor(w, caps(), state({ targets: [dir], clip: true })), ['share', 'organize'])
    assert.deepEqual(rows.flatMap(r => 'menu' in r ? [r.menu] : []), ['share', 'transfer', 'organize'], w)
    const top = rows.flatMap(r => 'cmd' in r ? [r.cmd] : [])
    for (const c of ['moveTo', 'copyTo', 'copyPath'] as const) assert.ok(!top.includes(c) && cmds(rows).includes(c), `${w}: ${c}`)
    for (const c of ['open', 'cut', 'copy', 'paste', 'rename', 'zip', 'remove'] as const) assert.ok(top.includes(c), `${w}: ${c}`)
  }
  assert.ok(!layout('folder', availFor('folder', caps(), state({ targets: [dir] }))).some(r => 'menu' in r && r.menu !== 'transfer'))
})

test('Tasten: dieselbe Belegung für alle Orte', () => {
  const k = (key: string, o: Partial<{ code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}, env = {}) =>
    keyAction({ key, ctrlKey: false, altKey: false, shiftKey: false, ...o }, { commander: true, tiles: false, dual: false, props: true, count: 1, ...env })
  assert.deepEqual(k('Delete'), { cmd: 'remove' })
  assert.deepEqual(k('F8'), { cmd: 'remove' })
  assert.deepEqual(k('F2'), { cmd: 'rename' })
  assert.deepEqual(k('F2', {}, { count: 3 }), { cmd: 'bulkRename' })
  assert.deepEqual(k('F6', { shiftKey: true }), { act: 'renameOne' })
  assert.deepEqual(k('F7'), { cmd: 'mkdir' })
  assert.deepEqual(k('N', { ctrlKey: true, shiftKey: true }), { cmd: 'mkdir' })
  assert.deepEqual(k('z', { ctrlKey: true }), { cmd: 'undo' })
  assert.deepEqual(k('F5'), { cmd: 'copyTo' })
  assert.deepEqual(k('F5', {}, { commander: false }), { cmd: 'refresh' })
  assert.deepEqual(k('F5', {}, { dual: true }), { act: 'copyOther' })
  assert.deepEqual(k('F6'), { cmd: 'moveTo' })
  assert.deepEqual(k('+', { code: 'Equal' }), { cmd: 'selectAdd' })
  assert.deepEqual(k('-', { code: 'NumpadSubtract' }), { cmd: 'selectSub' })
  assert.deepEqual(k('ArrowRight'), null)
  assert.deepEqual(k('ArrowRight', {}, { tiles: true }), { move: 'right', extend: false })
  assert.deepEqual(k('ArrowUp', { altKey: true }), { act: 'up' })
  assert.deepEqual(k(' ', { code: 'Space', ctrlKey: true }), { cmd: 'props' })
  assert.deepEqual(k('a'), null, 'Buchstaben gehören dem Springen per Tippen')
})

test('Freier Name', () => {
  assert.equal(freeName('Neuer Ordner', []), 'Neuer Ordner')
  assert.equal(freeName('Neuer Ordner', ['neuer ordner', 'Neuer Ordner (2)']), 'Neuer Ordner (3)')
  assert.equal(freeName('Neue Textdatei', ['Neue Textdatei.txt'], '.txt'), 'Neue Textdatei (2).txt')
})

