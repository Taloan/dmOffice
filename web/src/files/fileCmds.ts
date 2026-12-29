// [feature:filecmds]
/**
 * Datei- und Ordnerbefehle an einer Stelle (Kennung filecmds): welche Befehle es an welchem Ort gibt, in welcher Reihenfolge, und
 * welche Taste welchen Befehl auslöst. Gilt für „Meine Dateien“ und externe Ordner (auch die Ablage von dmOffice Desktop).
 * Reines TypeScript ohne React, damit es sich mit node --test prüfen lässt (web/tests/fileCmds.test.ts). Texte, Symbole und
 * Darstellung: useFileCmds.tsx.
 *
 * Regel: Kann ein Ort einen Befehl nicht, fehlt er überall (Avail ohne Eintrag). Passt nur der Zustand nicht (nichts markiert,
 * keine Zwischenablage …), ist er im Menüband grau und fehlt im Kontextmenü (Avail false).
 */

export type CmdId =
  | 'open' | 'newTab' | 'mkdir' | 'newText' | 'newMd' | 'uploadFiles' | 'uploadDir'
  | 'rename' | 'bulkRename' | 'download' | 'zip' | 'cut' | 'copy' | 'paste' | 'copyPath' | 'moveTo' | 'copyTo'
  | 'props' | 'details' | 'selectAll' | 'selectAdd' | 'selectSub' | 'selectInvert' | 'undo' | 'refresh' | 'remove'

/** item: Rechtsklick auf Einträge; empty: auf die freie Fläche; folder: auf einen Ordner im Ordnerbaum; ribbon: Menüband „Start“ */
export type Where = 'item' | 'empty' | 'folder' | 'ribbon'

/** Je Befehl: fehlt = gibt es hier nicht (ausgeblendet), false = gerade nicht möglich, true = möglich */
export type Avail = Partial<Record<CmdId, boolean>>

/** Untermenüs im Kontextmenü */
export type Group = 'share' | 'transfer' | 'organize'
/** Ein Eintrag der Reihenfolge: Befehl, Strich, Platz für Einträge, die es nur an einem Ort gibt (@…), Menü im Menüband (#new, #upload) bzw. Untermenü */
export type Line = CmdId | '-' | `@${string}` | '#new' | '#upload' | `#${Group}`

export const ORDER: Record<Where, Line[]> = {
  item: ['open', 'newTab',
    '@place', '@open',
    '-', 'cut', 'copy', 'paste', 'rename', 'bulkRename',
    '-', '#share', '#transfer', '#organize', 'download', 'zip', '@load',
    '-', 'props', 'details', '@clip', '-', 'remove'],
  empty: ['mkdir', 'newText', 'newMd', '@new', 'uploadFiles', 'uploadDir', 'paste', '-',
    'selectAll', 'selectAdd', 'selectSub', 'selectInvert',
    'refresh'],
  folder: ['open', 'newTab',
    'mkdir',
    '-', 'cut', 'copy', 'paste', 'rename',
    '-', '#share', '#transfer', '#organize', 'zip',
    '-', 'props', '-', 'remove'],
  ribbon: ['#new', '#upload', '-', '@start', 'open',
    'download', '@share', 'rename', 'remove', '@remove',
    '-', 'cut', 'copy', 'paste', 'moveTo', 'undo', '-', 'refresh', '@end'],
}
/** Befehle in den Menüs „Neu“ und „Hochladen“ des Menübands */
export const RIBBON_NEW: Line[] = ['mkdir', 'newText', 'newMd', '@new']
export const RIBBON_UPLOAD: CmdId[] = ['uploadFiles', 'uploadDir']
/** Inhalt der Untermenüs. Bleibt nur ein Eintrag übrig, steht er direkt im Menü (CmdItems). */
export const GROUPS: Record<Group, Line[]> = {
  share: ['@share'],
  transfer: ['moveTo', 'copyTo', 'copyPath'],
  organize: ['@organize'],
}

export type Row = { cmd: CmdId; enabled: boolean } | { slot: string } | { divider: true } | { menu: 'new' | 'upload' | Group; rows: Row[] }

/** Striche nur zwischen Gruppen: keine am Anfang, am Ende oder doppelt */
function tidy(rows: Row[]): Row[] {
  const out: Row[] = []
  for (const r of rows) {
    if ('divider' in r && (!out.length || 'divider' in out[out.length - 1])) continue
    out.push(r)
  }
  while (out.length && 'divider' in out[out.length - 1]) out.pop()
  return out
}

/**
 * Was an einem Ort erscheint, in der festen Reihenfolge. slots: Plätze, die der Ort füllt (@open, @share …). Im Menüband bleiben
 * Befehle mit false grau stehen, in Menüs fehlen sie. „Neu“ und „Hochladen“ im Menüband nur, wenn darin etwas möglich ist.
 */
export function layout(where: Where, avail: Avail, slots: Iterable<string> = []): Row[] {
  const has = new Set(slots)
  const ribbon = where === 'ribbon'
  const line = (l: Line): Row | null => {
    if (l === '-') return { divider: true }
    if (l.startsWith('@')) return has.has(l.slice(1)) ? { slot: l.slice(1) } : null
    if (l === '#new' || l === '#upload') {
      // Im Menü „Neu“/„Hochladen“ bleibt ein gerade nicht möglicher Eintrag grau; ganz ohne Einträge fehlt das Menü
      const rows = (l === '#new' ? RIBBON_NEW : RIBBON_UPLOAD).map(x => line(x)).filter((x): x is Row => !!x)
      return rows.length ? { menu: l === '#new' ? 'new' : 'upload', rows } : null
    }
    if (l.startsWith('#')) {
      const g = l.slice(1) as Group
      const rows = GROUPS[g].map(x => line(x)).filter((x): x is Row => !!x)
      return rows.length ? { menu: g, rows } : null
    }
    const v = avail[l as CmdId]
    if (v === undefined || (!v && !ribbon)) return null
    return { cmd: l as CmdId, enabled: v }
  }
  return tidy(ORDER[where].map(l => line(l)).filter((x): x is Row => !!x))
}

/** Ein Eintrag einer Liste, so weit die Befehle ihn kennen müssen */
export interface CmdEntry { path: string; name: string; isDir: boolean }

/** Was ein Ort grundsätzlich kann (fehlt etwas, fehlt der Befehl überall) */
export interface Caps {
  /** Schreiben im Ort überhaupt (nur lesen: alles Ändernde fehlt) */
  write: boolean
  uploadDir: boolean
  newText: boolean
  newTab: boolean
  zip: boolean
  props: boolean
  copyPath: boolean
  bulkRename: boolean
  details: boolean
  undo: boolean
  selectPattern: boolean
  /** Datei in der Vorschau öffnen können (sonst: herunterladen) */
  view: (e: CmdEntry) => boolean
  /** Fester Eintrag: nicht löschen, umbenennen, ausschneiden, verschieben (pathLock.ts) */
  fixed?: (e: CmdEntry) => boolean
  /** Ordner, in den nichts hinzukommt (pathLock.ts) */
  closed?: (e: CmdEntry) => boolean
  /** Der geöffnete Ordner nimmt nichts auf (pathLock.ts, z. B. „[DMS]“): Neu, Hochladen, Einfügen im Menüband grau, im Menü weg */
  closedHere?: boolean
}

/** Stand im Moment */
export interface CmdState {
  /** Markierte bzw. angeklickte Einträge; im Menüband ohne Markierung der geöffnete Ordner, wenn er änderbar ist (ribbonfolder) */
  targets: CmdEntry[]
  /** Ziele sind der geöffnete Ordner (Menüband ohne Markierung) */
  curDir?: boolean
  clip: boolean
  busy: boolean
  /** Rückgängig hat gerade etwas */
  undoable: boolean
  /** Gibt es etwas zum Auswählen bzw. Abwählen (freie Fläche) */
  any: boolean
  anySelected: boolean
}

/** Verfügbarkeit für einen externen Ordner (und alles, was sich ebenso verhält) */
export function availFor(where: Where, caps: Caps, s: CmdState): Avail {
  const a: Avail = {}
  const l = s.targets, one = l.length === 1 ? l[0] : null, w = caps.write
  const has = l.length > 0
  // Feste Einträge (pathLock.ts) bleiben bei Ändernden außen vor; sind nur solche markiert, geht es nicht
  const free = caps.fixed ? l.filter(x => !caps.fixed!(x)).length > 0 : has
  const shut = (e: CmdEntry | null) => !!e && !!caps.closed?.(e)
  const add = w && !caps.closedHere
  if (where === 'empty') {
    if (add) {
      a.mkdir = true
      if (caps.newText) a.newText = true
      a.uploadFiles = true
      if (caps.uploadDir) a.uploadDir = true
      a.paste = s.clip
    }
    a.selectAll = s.any
    if (caps.selectPattern) { a.selectAdd = s.any; a.selectSub = s.anySelected; a.selectInvert = s.any }
    a.refresh = true
    return a
  }
  if (where === 'folder') {
    const root = !one?.path
    a.open = true
    if (caps.newTab) a.newTab = true
    if (w && !shut(one)) a.mkdir = true
    if (!root) { if (w && free) a.cut = true; a.copy = true }
    if (w && !shut(one)) a.paste = s.clip
    if (caps.copyPath) a.copyPath = true
    if (caps.zip && !root) a.zip = true
    if (!root && w) { if (free) { a.rename = true; a.moveTo = true } a.copyTo = true; if (free) a.remove = true }
    if (caps.props) a.props = true
    return a
  }
  if (where === 'item') {
    if (!has) return a
    if (one && (one.isDir || caps.view(one))) a.open = true
    if (one?.isDir && caps.newTab) a.newTab = true
    if (w && one && free) a.rename = true
    if (w && !one && caps.bulkRename && free) a.bulkRename = true
    if (one && !one.isDir) a.download = true
    else if (caps.zip) a.zip = true
    else if (l.some(x => !x.isDir)) a.download = true
    if (w && free) a.cut = true
    a.copy = true
    if (w && one?.isDir && !shut(one)) a.paste = s.clip
    if (caps.copyPath && one) a.copyPath = true
    if (w) { if (free) a.moveTo = true; a.copyTo = true }
    if (caps.props && one?.isDir) a.props = true
    if (caps.details) a.details = true
    if (w && free) a.remove = true
    return a
  }
  // Menüband: Befehle bleiben stehen, grau, wenn gerade nichts passt
  if (w) {
    a.mkdir = add
    if (caps.newText) a.newText = add
    a.uploadFiles = add && !s.busy
    if (caps.uploadDir) a.uploadDir = add && !s.busy
  }
  a.open = !!one && !s.curDir && (one.isDir || caps.view(one))
  a.download = has && (caps.zip || l.some(x => !x.isDir))
  if (w) {
    a.rename = free && (!!one || caps.bulkRename)
    a.remove = free && !s.busy
    a.cut = free
    a.paste = add && s.clip && !s.busy
    a.moveTo = free && !s.busy
  }
  a.copy = has
  if (caps.undo) a.undo = s.undoable
  a.refresh = true
  return a
}

/** Was eine Taste in einer Liste auslöst: ein Befehl, eine Bewegung oder etwas, das nur die Liste kennt */
export type KeyHit =
  | { cmd: CmdId }
  | { move: 'down' | 'up' | 'left' | 'right' | 'home' | 'end'; extend: boolean }
  | { act: 'up' | 'escape' | 'toggle' | 'hidden' | 'view' | 'edit' | 'copyOther' | 'moveOther' | 'renameOne' }

export interface KeyEnv {
  /** Commander-Tasten (F3–F8, Einfg, + \ *, Strg+R, Alt+.) */
  commander: boolean
  /** Kacheln: Pfeil links/rechts bewegt */
  tiles: boolean
  /** Zwei Fenster offen: F5/F6 gehen ins andere Fenster */
  dual: boolean
  /** Eigenschaften (Strg+Leertaste) */
  props: boolean
  /** Etwas markiert: F2 mit mehreren = Sammelumbenennung */
  count: number
}

/**
 * Tastenbelegung der Dateilisten, gleich für alle Orte. Tippen zum Springen (typeahead) prüft die Liste selbst vorher.
 * null: die Taste gehört nicht den Dateibefehlen.
 */
export function keyAction(e: { key: string; code?: string; ctrlKey: boolean; metaKey?: boolean; altKey: boolean; shiftKey: boolean }, env: KeyEnv): KeyHit | null {
  const ctrl = e.ctrlKey || !!e.metaKey, alt = e.altKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (env.commander && !ctrl && !alt) {
    switch (e.key) {
      case 'F3': return { act: 'view' }
      case 'F4': return { act: 'edit' }
      case 'F5': return env.dual ? { act: 'copyOther' } : { cmd: 'copyTo' }
      case 'F6': return e.shiftKey ? { act: 'renameOne' } : env.dual ? { act: 'moveOther' } : { cmd: 'moveTo' }
      case 'F7': return { cmd: 'mkdir' }
      case 'F8': return { cmd: 'remove' }
      case 'Insert': return { act: 'toggle' }
    }
    if (e.code === 'NumpadAdd' || (e.key === '+' && e.code !== 'NumpadAdd')) return { cmd: 'selectAdd' }
    if (e.code === 'NumpadSubtract' || e.key === '\\') return { cmd: 'selectSub' }
    if (e.code === 'NumpadMultiply' || e.key === '*') return { cmd: 'selectInvert' }
  }
  if (env.commander && ctrl && !alt && !e.shiftKey && k === 'r') return { cmd: 'refresh' }
  if (env.commander && alt && !ctrl && e.key === '.') return { act: 'hidden' }
  if (env.commander && env.props && ctrl && e.code === 'Space') return { cmd: 'props' }
  if (ctrl && !alt) {
    if (e.shiftKey && k === 'n') return { cmd: 'mkdir' }
    if (e.shiftKey) return null
    if (k === 'a') return { cmd: 'selectAll' }
    if (k === 'c') return { cmd: 'copy' }
    if (k === 'x') return { cmd: 'cut' }
    if (k === 'v') return { cmd: 'paste' }
    if (k === 'z') return { cmd: 'undo' }
    return null
  }
  if (alt && !ctrl && e.key === 'ArrowUp') return { act: 'up' }
  if (alt || ctrl) return null
  switch (e.key) {
    case 'Delete': return { cmd: 'remove' }
    case 'F2': return { cmd: env.count > 1 ? 'bulkRename' : 'rename' }
    case 'Enter': return { cmd: 'open' }
    case ' ': return { act: 'view' }
    case 'Backspace': return { act: 'up' }
    case 'F5': return { cmd: 'refresh' }
    case 'Escape': return { act: 'escape' }
    case 'ArrowDown': return { move: 'down', extend: e.shiftKey }
    case 'ArrowUp': return { move: 'up', extend: e.shiftKey }
    case 'ArrowRight': return env.tiles ? { move: 'right', extend: e.shiftKey } : null
    case 'ArrowLeft': return env.tiles ? { move: 'left', extend: e.shiftKey } : null
    case 'Home': return { move: 'home', extend: e.shiftKey }
    case 'End': return { move: 'end', extend: e.shiftKey }
  }
  return null
}

/** Freier Name für einen neuen Eintrag: „Neuer Ordner“, belegt: „Neuer Ordner (2)“ … (Endung bleibt hinten) */
export function freeName(base: string, taken: Iterable<string>, ext = ''): string {
  const t = new Set([...taken].map(x => x.toLowerCase()))
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? base + ext : `${base} (${n})${ext}`
    if (!t.has(name.toLowerCase())) return name
  }
  return base + ext
}
// [/feature:filecmds]
