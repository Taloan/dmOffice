// Gemeinsames Bearbeiten einer Tabelle (docs/office-gemeinsam.md). Ausgetauscht werden nur Einzelschritte (Op), nie ganze Dateien.
// Verbindung, Reihenfolge und Speichern: session.ts.
import { readCheckOp, mapChecks, mapRule, readChecks, yieldCheck } from './checks.ts'
import { mapConds, readCondOp, readConds, renameInCondOp } from './conds.ts'
import { renameInFormula } from './formula.ts'
import { run } from './grid.ts'
import { type Comment, readComment, readCommentPart, yieldComment } from './comments.ts'
import { readBands } from './delRows.ts'
import { readHidden } from './hide.ts'
import { crossSort, tidySorts } from './layout.ts'
import { FILE_ID, IMAGE_TYPES, isBase64, isPic, isPicId, readPicPart, usedFiles } from './images.ts'
import { readName } from './names.ts'
import { type Run, runsFit } from './runs.ts' // [feature:xlsxkeep]
import { readBack, readOwn } from './sheetOwn.ts' // [feature:xlsxkeep]
import { MAX_LEVEL, readOutline, readPrint, readPrintChange } from './outline.ts' // [feature:xlsxprint]
import { mapName, mapTabStep, readTabStep, splitTab, yieldTab } from './tabSteps.ts' // [feature:tableformat]
import { type Options, SEND_MAX, Session, type Written } from './session.ts'
// [feature:tablelinks]
import { apply, type Cell, fileOps, MAX_COLS, MAX_ROWS, type Op, readLink, readStyle as readLook, readTable, readUrl, targetOf, type Sheet, type Table, transformAll, writeTable } from './table.ts'
// [feature:tablelinks:else]
// import { apply, type Cell, fileOps, MAX_COLS, MAX_ROWS, type Op, readLink, readStyle as readLook, readTable, type Sheet, type Table, transformAll, writeTable } from './table.ts'
// [/feature:tablelinks]

/** Ändert sich die Bedeutung der Schritte, steigt die Nummer: Alte und neue Oberflächen arbeiten dann nie zusammen an einer Datei. */
// [feature:tableformat]
const STEPS = 'dmtable/7'
// [feature:tableformat:else]
// const STEPS = 'dmtable/6'
// [/feature:tableformat]
export const FORMAT = STEPS

// ---------------- Schritte lesen und teilen ----------------

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isKey = (k: string) => /^[A-Z]{1,3}[1-9]\d{0,6}$/.test(k)
const entries = <T>(x: unknown, key: (k: string) => boolean, read: (v: unknown) => T | undefined): Record<string, T> | null => {
  if (!isObject(x)) return null
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(x)) { const y = key(k) ? read(v) : undefined; if (y !== undefined) out[k] = y }
  return Object.keys(out).length ? out : null
}
// [feature:xlsxkeep]
const readContent = (x: unknown) => x === null ? null : !isObject(x) ? undefined : typeof x.f === 'string' ? { f: x.f } : ['string', 'number', 'boolean'].includes(typeof x.v) ? { v: x.v as Cell['v'], ...(typeof x.x === 'string' && x.x ? { x: x.x } : {}), ...(typeof x.v === 'string' && runsFit(x.rt as never, x.v) ? { rt: x.rt as Run[] } : {}) } : {}
// [feature:xlsxkeep:else]
// const readContent = (x: unknown) => x === null ? null : !isObject(x) ? undefined : typeof x.f === 'string' ? { f: x.f } : ['string', 'number', 'boolean'].includes(typeof x.v) ? { v: x.v as Cell['v'], ...(typeof x.x === 'string' && x.x ? { x: x.x } : {}) } : {}
// [/feature:xlsxkeep]
/** Aussehen nur geprüft (table.ts): Farben und Schrift gelangen ins CSS */
const readStyle = (x: unknown) => x === null ? null : readLook(x, true)
const whole = (n: unknown, min: number, max: number): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
const isIndex = (k: string) => /^\d{1,6}$/.test(k)
const size = (v: unknown) => v === null || typeof v === 'number' && v > 0 && v < 10_000 ? v : undefined
const texts = (v: unknown) => v === null ? null : Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : undefined
const span = (v: unknown): [number, number] | null | undefined => v === null ? null : Array.isArray(v) && v.length === 2 && whole(v[0], 1, MAX_ROWS) && whole(v[1], 1, MAX_COLS) && v[0] * v[1] > 1 ? [v[0], v[1]] : undefined
const readState = (v: unknown) => v === 'hidden' || v === 'veryHidden' ? v : undefined
const readFilter = (f: unknown) => isObject(f) && whole(f.r, 0, MAX_ROWS) && whole(f.r2, f.r, MAX_ROWS) && whole(f.c1, 0, MAX_COLS) && whole(f.c2, f.c1, MAX_COLS) ? { r: f.r, r2: f.r2, c1: f.c1, c2: f.c2 } : undefined
/** Jede Zeile genau einmal: Sonst ginge beim Umordnen Inhalt verloren */
const isOrder = (l: unknown): l is number[] => { if (!Array.isArray(l) || !l.length || l.length > MAX_ROWS) return false; const seen = new Set<number>(); return l.every(x => whole(x, 0, l.length - 1) && !seen.has(x) && !!seen.add(x)) }

/** Schritte aus einer Sendung. Ungültiges fällt weg, auf jedem Gerät gleich; die eigenen laufen vor dem Anwenden ebenfalls hier durch. */
export function readOps(x: unknown): Op[] {
  return (Array.isArray(x) ? x : []).flatMap((o: unknown): Op[] => {
    if (!isObject(o)) return []
    if (o.t === 'addSheet') {
      const s = o.sheet
      if (!isObject(s) || typeof s.id !== 'string' || !s.id || typeof s.name !== 'string' || !s.name || !whole(o.at, 0, 10_000)) return []
      const cells = entries(s.cells, isKey, v => {
        // [feature:tablelinks]
        const c = readContent(v) as Cell | null | undefined, st = isObject(v) ? readLook(v.s) : undefined, l = isObject(v) ? readLink(v.l) : undefined, u = !l && isObject(v) ? readUrl(v.u) : undefined
        return c ? { ...c, ...(st ? { s: st } : {}), ...(l ? { l } : {}), ...(u ? { u } : {}) } : undefined
        // [feature:tablelinks:else]
        // const c = readContent(v) as Cell | null | undefined, st = isObject(v) ? readLook(v.s) : undefined, l = isObject(v) ? readLink(v.l) : undefined
        // return c ? { ...c, ...(st ? { s: st } : {}), ...(l ? { l } : {}) } : undefined
        // [/feature:tablelinks]
      }), cols = entries(s.cols, k => /^\d{1,5}$/.test(k), v => typeof v === 'number' ? v : undefined)
      const rows = entries(s.rows, isIndex, v => size(v) ?? undefined), merges = entries(s.merges, isKey, v => span(v) ?? undefined), images = entries(s.images, isPicId, v => isPic(v) ? readPicPart(v) ?? undefined : undefined) as Sheet['images'] | null, checks = readChecks(s.checks), conds = readConds(s.conds), comments = entries(s.comments, isKey, readComment), hidden = readHidden(s.hidden), state = readState(s.state), outline = readOutline(s.outline), print = readPrint(s.print), // [feature:xlsxprint]
        z = isObject(s.freeze) ? s.freeze : {}, f = readFilter(s.filter), hide = f && entries((s.filter as { hide?: unknown }).hide, isIndex, v => texts(v) ?? undefined)
      return [{ t: 'addSheet', at: o.at, sheet: { id: s.id, name: s.name, cells: cells ?? {}, ...(cols ? { cols } : {}), ...(rows ? { rows } : {}), ...(merges ? { merges } : {}), ...(images ? { images } : {}), ...(checks ? { checks } : {}), ...(conds ? { conds } : {}), ...(comments ? { comments } : {}), ...(hidden ? { hidden } : {}), ...(state ? { state } : {}),
        ...(outline ? { outline } : {}), ...(print ? { print } : {}), // [feature:xlsxprint]
        ...(readOwn(s.own) ? { own: readOwn(s.own) } : {}), // [feature:xlsxkeep]
        ...(whole(z.r, 0, MAX_ROWS) && whole(z.c, 0, MAX_COLS) && z.r + z.c > 0 ? { freeze: { r: z.r, c: z.c } } : {}), ...(f ? { filter: { ...f, ...(hide ? { hide } : {}) } } : {}) } }]
    }
    if (o.t === 'tab' || o.t === 'ren') return readTabStep(o) // [feature:tableformat]
    if (o.t === 'name') { const c = entries(o.c, k => !!k && k.length <= 255 && !k.startsWith('__'), v => v === null ? null : readName(v)); return c ? [{ t: 'name', c }] : [] }
    if (o.t === 'file') return typeof o.id === 'string' && FILE_ID.test(o.id) && typeof o.name === 'string' && IMAGE_TYPES.includes(o.mime as string) && whole(o.size, 4, 1e8) && whole(o.at, 0, o.size) && o.at % 4 === 0 && isBase64(o.data)
      && (o.at + o.data.length === o.size || o.at + o.data.length < o.size && !o.data.includes('=')) ? [{ t: 'file', id: o.id, name: o.name, mime: o.mime as string, size: o.size, at: o.at, data: o.data }] : []
    if (typeof o.s !== 'string') return []
    const s = o.s
    switch (o.t) {
      case 'val': { const c = entries(o.c, isKey, readContent); return c ? [{ t: 'val', s, c,
      }] : [] }
      case 'style': { const c = entries(o.c, isKey, readStyle); return c ? [{ t: 'style', s, c,
      }] : [] }
      // [feature:tablelinks]
      case 'link': { const c = entries(o.c, isKey, v => v === null ? null : isObject(v) && 'u' in v ? (readUrl(v.u) ? { u: readUrl(v.u)! } : undefined) : readLink(v)); return c ? [{ t: 'link', s, c }] : [] }
      // [feature:tablelinks:else]
      // case 'link': { const c = entries(o.c, isKey, v => v === null ? null : readLink(v)); return c ? [{ t: 'link', s, c }] : [] }
      // [/feature:tablelinks]
      case 'width': { const c = entries(o.c, k => /^\d{1,5}$/.test(k), v => v === null || typeof v === 'number' ? v : undefined); return c ? [{ t: 'width', s, c }] : [] }
      case 'height': { const c = entries(o.c, isIndex, size); return c ? [{ t: 'height', s, c }] : [] }
      case 'merge': { const c = entries(o.c, isKey, span); return c ? [{ t: 'merge', s, c }] : [] }
      case 'image': { const c = entries(o.c, isPicId, readPicPart); return c ? [{ t: 'image', s, c }] : [] }
      case 'comment': { const c = entries(o.c, isKey, readCommentPart); return c ? [{ t: 'comment', s, c }] : [] }
      // [feature:xlsxprint]
      case 'group': { const c = entries(o.c, isIndex, v => v === null || whole(v, 1, MAX_LEVEL) ? v : undefined); return (o.axis === 'row' || o.axis === 'col') && c ? [{ t: 'group', s, axis: o.axis, c }] : [] }
      case 'print': { const c = readPrintChange(o.c); return c ? [{ t: 'print', s, c }] : [] }
      // [/feature:xlsxprint]
      case 'hide': { const max = o.axis === 'row' ? MAX_ROWS : MAX_COLS; return (o.axis === 'row' || o.axis === 'col') && whole(o.at, 0, max - 1) && whole(o.n, 1, max - o.at) && typeof o.on === 'boolean' ? [{ t: 'hide', s, axis: o.axis, at: o.at, n: o.n, on: o.on }] : [] }
      case 'state': { const v = o.v === null ? null : readState(o.v); return v === undefined ? [] : [{ t: 'state', s, v }] }
      case 'rule': { const c = entries(o.c, isIndex, texts); return c ? [{ t: 'rule', s, c }] : [] }
      case 'check': return readCheckOp(o)
      case 'cond': return readCondOp(o)
      case 'freeze': return whole(o.r, 0, MAX_ROWS) && whole(o.c, 0, MAX_COLS) ? [{ t: 'freeze', s, r: o.r, c: o.c }] : []
      case 'filter': { const f = o.f === null ? null : readFilter(o.f); return f === undefined ? [] : [{ t: 'filter', s, f }] }
      case 'sort': return isOrder(o.from) && whole(o.r, 0, MAX_ROWS) && whole(o.c1, 0, MAX_COLS) && whole(o.c2, o.c1, MAX_COLS) ? [{ t: 'sort', s, r: o.r, c1: o.c1, c2: o.c2, from: o.from, ...(o.keep === true ? { keep: true } : {}), ...(o.via === true ? { via: true } : {}) }] : []
      // [feature:xlsxkeep]
      case 'ins': case 'del': { const max = o.axis === 'row' ? MAX_ROWS : MAX_COLS; return (o.axis === 'row' || o.axis === 'col') && whole(o.at, 0, max) && whole(o.n, 1, max) ? [{ t: o.t, s, axis: o.axis, at: o.at, n: o.n, ...(o.t === 'del' && o.axis === 'row' && readBands(o.b, o.n) ? { b: readBands(o.b, o.n) } : {}), ...(o.t === 'ins' && readBack(o.back) ? { back: readBack(o.back) } : {}),
      }] : [] }
      // [feature:xlsxkeep:else]
      // case 'ins': case 'del': { const max = o.axis === 'row' ? MAX_ROWS : MAX_COLS; return (o.axis === 'row' || o.axis === 'col') && whole(o.at, 0, max) && whole(o.n, 1, max) ? [{ t: o.t, s, axis: o.axis, at: o.at, n: o.n, ...(o.t === 'del' && o.axis === 'row' && readBands(o.b, o.n) ? { b: readBands(o.b, o.n) } : {}) }] : [] }
      // [/feature:xlsxkeep]
      case 'delSheet': return [{ t: 'delSheet', s }]
      case 'renSheet': return typeof o.name === 'string' && o.name ? [{ t: 'renSheet', s, name: o.name }] : []
      default: return []
    }
  })
}
/** Große Schritte (eingefügte Liste, kopiertes Blatt) in mehrere mit demselben Ergebnis teilen. */
export function splitOp(op: Op, max = SEND_MAX): Op[] {
  if (JSON.stringify(op).length <= max) return [op]
  if (op.t === 'file') {
    const n = Math.max(4, Math.floor((max - 400) / 4) * 4), out: Op[] = []
    for (let i = 0; i < op.data.length; i += n) out.push({ ...op, at: op.at + i, data: op.data.slice(i, i + n) })
    return out
  }
  // [feature:xlsxkeep]
  // Diagramme mit eigenem Aussehen sind groß: jedes für sich
  if (op.t === 'addSheet' && Object.values(op.sheet.images ?? {}).some(p => p.cx)) { const { images, ...sheet } = op.sheet; return [...splitOp({ ...op, sheet }, max), ...splitOp({ t: 'image', s: sheet.id, c: images! }, max)] }
  // [/feature:xlsxkeep]
  if (op.t === 'addSheet') {
    const { cells, cols, comments, ...sheet } = op.sheet, pick = <T>(f: (c: Cell) => T | undefined) => Object.fromEntries(Object.entries(cells).flatMap(([k, c]) => { const v = f(c); return v === undefined ? [] : [[k, v]] })) as Record<string, T>
    // [feature:tablelinks]
    const rest = readOps([{ t: 'val', s: sheet.id, c: pick(c => c.f !== undefined ? { f: c.f } : c.v !== undefined ? { v: c.v, ...(c.x ? { x: c.x } : {}) } : undefined) }, { t: 'style', s: sheet.id, c: pick(c => c.s) }, { t: 'link', s: sheet.id, c: pick(c => targetOf(c)) }, { t: 'comment', s: sheet.id, c: (comments ?? {}) as Record<string, Comment> }])
    // [feature:tablelinks:else]
    // const rest = readOps([{ t: 'val', s: sheet.id, c: pick(c => c.f !== undefined ? { f: c.f } : c.v !== undefined ? { v: c.v, ...(c.x ? { x: c.x } : {}) } : undefined) }, { t: 'style', s: sheet.id, c: pick(c => c.s) }, { t: 'link', s: sheet.id, c: pick(c => c.l) }, { t: 'comment', s: sheet.id, c: (comments ?? {}) as Record<string, Comment> }])
    // [/feature:tablelinks]
    return [{ ...op, sheet: { ...sheet, cells: {}, ...(cols ? { cols } : {}) } }, ...rest.flatMap(o => splitOp(o, max))]
  }
  // [feature:tableformat]
  if (op.t === 'tab') { const l = splitTab(op); return l.length < 2 ? l : l.flatMap(o => splitOp(o, max)) }
  // [/feature:tableformat]
  const all = 'c' in op ? Object.entries(op.c) : []
  if (all.length < 2) return [op]
  const half = all.length >> 1
  return [all.slice(0, half), all.slice(half)].flatMap(x => splitOp({ ...op, c: Object.fromEntries(x) } as Op, max))
}

// ---------------- Offene Schritte anpassen ----------------

/** Nur Blätter und ihre Namen: mehr braucht das Anpassen nicht. */
const bones = ({ files: _, ...t }: Table): Table => ({ ...t, sheets: t.sheets.map(s => ({ id: s.id, name: s.name, cells: {} })) })
const bend = (t: Table, op: Op): Table => op.t === 'addSheet' ? apply(t, { ...op, sheet: { id: op.sheet.id, name: op.sheet.name, cells: {} } }) : op.t === 'delSheet' || op.t === 'renSheet' ? apply(t, op) : t
const nameIn = (t: Table, op: Op) => 's' in op ? t.sheets.find(s => s.id === op.s)?.name ?? '' : ''
const without = <T extends Op>(op: T, c: Record<string, unknown>): Op[] => Object.keys(c).length
  ? [{ ...op, c } as unknown as Op] : []

/** Was ein anderer inzwischen geändert hat, fasst Rückgängig nicht mehr an. */
function yieldTo(op: Op, done: Op): Op[] {
  if ('s' in op && 's' in done && op.s === done.s) {
    if (op.t === 'state' && done.t === 'state') return []
    if (op.t === 'freeze' && done.t === 'freeze' || op.t === 'filter' && (done.t === 'filter' || done.t === 'rule')) return []
    if (op.t === 'sort' && done.t === 'sort' && op.c1 <= done.c2 && op.c2 >= done.c1 && op.r < done.r + done.from.length && done.r < op.r + op.from.length) return []
  }
  if (op.t === 'tab' || op.t === 'ren') return yieldTab(op, done) // [feature:tableformat]
  if (op.t === 'name' || done.t === 'name') return op.t === 'name' && done.t === 'name' ? without(op, Object.fromEntries(Object.entries(op.c).filter(([k]) => !(k in done.c)))) : [op]
  if (op.t === 'check' && done.t === 'check' && op.s === done.s) return yieldCheck(op, done)
  if (op.t === 'cond') return done.t === 'cond' && op.s === done.s && op.id === done.id ? [] : [op]
  if (!('c' in op) || !('c' in done) || op.t === 'freeze' || done.t === 'freeze' || op.s !== done.s) return [op]
  if (op.t === 'style' && done.t === 'style') return without(op, Object.fromEntries(Object.entries(op.c).flatMap(([k, x]) => {
    if (!(k in done.c)) return [[k, x]]
    const theirs = done.c[k]
    if (!x || !theirs) return []
    const left = Object.entries(x).filter(([p]) => !(p in theirs))
    return left.length ? [[k, Object.fromEntries(left)]] : []
  })))
  if (op.t === 'comment' && done.t === 'comment') return without(op, Object.fromEntries(Object.entries(op.c).flatMap(([k, x]) => { const y = k in done.c ? yieldComment(x, done.c[k]) : x; return y === undefined ? [] : [[k, y]] })))
  if (op.t === 'image' && done.t === 'image') return without(op, Object.fromEntries(Object.entries(op.c).flatMap(([id, x]) => {
    if (!(id in done.c)) return [[id, x]]
    const theirs = done.c[id]
    if (!x || !theirs) return []
    // Lage und Größe gelten je als Ganzes
    const left = Object.entries(x).filter(([p]) => !Object.keys(theirs).some(q => part(q) === part(p)))
    return left.length ? [[id, Object.fromEntries(left)]] : []
  })))
  return op.t === done.t || (op.t === 'link' && done.t === 'val') ? without(op, Object.fromEntries(Object.entries(op.c).filter(([k]) => !(k in done.c)))) : [op]
}
const part = (p: string) => 'rcxy'.includes(p) ? 'place' : p === 'w' || p === 'h' ? 'size' : p
/** mine und theirs wurden beide auf dem Stand t gemacht, theirs gilt zuerst. Liefert beide so, dass sie nach dem jeweils anderen dasselbe meinen. */
function cross(t: Table, mine: Op[], theirs: Op[], undo: boolean): { mine: Op[]; theirs: Op[] } {
  if (!mine.length || !theirs.length) return { mine, theirs }
  const [a, ...as] = mine, [b, ...bs] = theirs
  if (as.length) { const x = cross(t, [a], theirs, undo), y = cross(bend(t, a), as, x.theirs, undo); return { mine: tidySorts([...x.mine, ...y.mine]), theirs: y.theirs } }
  if (bs.length) { const x = cross(t, [a], [b], undo), y = cross(bend(t, b), x.mine, bs, undo); return { mine: y.mine, theirs: tidySorts([...x.theirs, ...y.theirs]) } }
  const sorts = a.t === 'sort' && b.t === 'sort' && a.s === b.s ? crossSort(a, b, undo) : null
  if (sorts) return sorts
  // Umbenannte Blätter behandelt rebase() über ihre Id
  return { mine: b.t === 'renSheet' ? [a] : (undo ? yieldTo(a, b) : [a]).flatMap(o => transformAll(o, b, nameIn(t, b))), theirs: a.t === 'renSheet' ? [b] : transformAll(b, a, nameIn(t, a), true) }
}
// [feature:tableformat]
/** Formeln eines Schritts auf umbenannte Blätter umstellen; über Zwischennamen, damit zwei ihre Namen tauschen können */
function renameAll(from: Table, to: Table, map: (fix: (f: string) => string) => Op): Op | null {
  const pairs = from.sheets.flatMap(s => { const n = to.sheets.find(x => x.id === s.id)?.name; return n !== undefined && n !== s.name ? [[s.name, n]] : [] })
  return pairs.length ? map(f => { pairs.forEach(([a], i) => { f = renameInFormula(f, a, `\uE000${i}`) }); pairs.forEach(([, b], i) => { f = renameInFormula(f, `\uE000${i}`, b) }); return f }) : null
}
// [/feature:tableformat]
/** Blätter heißen nach dem fremden Schritt anders (umbenannt, oder ein neues Blatt bekam wegen Namensgleichheit eine Nummer): Formeln meinen weiter dasselbe Blatt. */
function renamed(op: Op, from: Table, to: Table): Op {
  // [feature:tableformat]
  if (op.t === 'tab') return renameAll(from, to, f => mapTabStep(op, f)) ?? op
  if (op.t === 'name' && Object.values(op.c).some(x => x?.col)) return renameAll(from, to, f => ({ ...op, c: Object.fromEntries(Object.entries(op.c).map(([k, x]) => [k, x && mapName(x, f)])) })) ?? op
  // [/feature:tableformat]
  if (op.t !== 'val' && op.t !== 'addSheet' && op.t !== 'name' && ((op.t !== 'check' && op.t !== 'cond') || !op.rule)) return op
  const pairs = from.sheets.flatMap(s => { const n = to.sheets.find(x => x.id === s.id)?.name; return n !== undefined && n !== s.name ? [[s.name, n]] : [] })
  if (!pairs.length) return op
  // Über Zwischennamen, damit zwei Blätter ihre Namen tauschen können
  const fix = (f: string) => { pairs.forEach(([a], i) => { f = renameInFormula(f, a, `${i}`) }); pairs.forEach(([, b], i) => { f = renameInFormula(f, `${i}`, b) }); return f }
  const cells = <T extends { f?: string; x?: string } | null>(c: Record<string, T>) => Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x?.f === undefined ? x?.x ? { ...x, x: fix(x.x) } : x : { ...x, f: fix(x.f) }])) as Record<string, T>
  if (op.t === 'check') return { ...op, rule: mapRule(op.rule!, fix) }
  if (op.t === 'cond') return renameInCondOp(op, fix)
  return op.t === 'val' ? { ...op, c: cells(op.c) } : op.t === 'name' ? { ...op, c: cells(op.c) } : { ...op, sheet: { ...op.sheet, cells: cells(op.sheet.cells), ...(op.sheet.checks ? { checks: mapChecks(op.sheet.checks, fix) } : {}), ...(op.sheet.conds ? { conds: mapConds(op.sheet.conds, fix) } : {}) } }
}
/** Offene Schritte (in Gruppen, nacheinander auf dem Stand t gemacht) an einen fremden anpassen, der vor ihnen gilt. theirs: was er hinter ihnen noch bedeutet. */
export function rebase(t: Table, groups: Op[][], done: Op, undo = false): { groups: Op[][]; theirs: Op[] } {
  let old = bones(t), now = bend(old, done), theirs = [done]
  const out = groups.map(g => g.flatMap(op => {
    const x = cross(old, [op], theirs, undo), mine = tidySorts(x.mine.map(o => renamed(o, old, now)))
    old = bend(old, op); now = mine.reduce(bend, now); theirs = tidySorts(x.theirs)
    return mine
  }))
  return { groups: out, theirs }
}

// ---------------- Sitzung ----------------

export interface TableOptions extends Options {
  sheetName: string
  /** Schritte anderer, passend zum angezeigten Stand: eigene Auswahl mitführen */
  onRemote?: (ops: Op[]) => void
}

export class Collab extends Session<TableOptions> {
  /** Angezeigter Stand: bestätigte Schritte und die eigenen offenen */
  table!: Table
  private confirmed!: Table
  private flight: { key: string; ops: Op[] } | null = null
  private queue: Op[] = []
  private undoing: Op[][] = []
  private redoing: Op[][] = []
  private theirs: Op[] = []

  get unsent() { return !!this.flight || this.queue.length > 0 }
  get canUndo() { return this.canEdit && this.undoing.length > 0 }
  get canRedo() { return this.canEdit && this.redoing.length > 0 }

  // ---------------- Eigene Änderungen ----------------

  do(ops: Op[]): Table {
    const x = this.local(ops)
    if (x) { this.undoing = [...this.undoing.slice(-199), x.back]; this.redoing = [] }
    return this.table
  }
  undo() { return this.back('undoing', 'redoing') }
  redo() { return this.back('redoing', 'undoing') }
  /** Liefert die ausgeführten Schritte (zum Anzeigen der Stelle). */
  private back(from: 'undoing' | 'redoing', to: 'undoing' | 'redoing'): Op[] {
    const ops = this[from][this[from].length - 1]
    if (!ops || !this.canEdit) return []
    this[from] = this[from].slice(0, -1)
    const x = this.local(ops)
    if (x) this[to] = [...this[to], x.back]
    return ops
  }
  private local(ops: Op[]) {
    if (!this.canEdit) return null
    // Genau das anwenden, was bei den anderen ankommt
    ops = readOps(JSON.parse(JSON.stringify(ops)))
    // Bilddaten, die es in der Tabelle schon gibt, gehen nicht noch einmal hinaus
    if (ops.some(o => o.t === 'file')) { let t = this.table; ops = ops.filter(o => { const next = apply(t, o), used = o.t !== 'file' || next !== t; t = next; return used }) }
    if (!ops.length) return null
    const r = run(this.table, ops)
    this.table = r.table
    this.queue = [...this.queue, ...ops]
    this.o.onChange(); void this.send()
    return r.step
  }

  // ---------------- Austausch ----------------

  protected get sentKey() { return this.flight?.key }
  protected load(text: string) {
    const t = readTable(text, this.o.sheetName)
    Object.assign(this, { confirmed: t, table: t, flight: null, queue: [], undoing: [], redoing: [], theirs: [] })
  }
  protected parcel(key: () => string) {
    if (!this.flight) {
      const parts = this.queue.flatMap(op => splitOp(op))
      let size = 0, n = 0
      while (n < parts.length && (n === 0 || size < SEND_MAX)) { size += JSON.stringify(parts[n]).length; n++ }
      this.flight = { key: key(), ops: parts.slice(0, n) }; this.queue = parts.slice(n)
    }
    return { key: this.flight.key, data: JSON.stringify(this.flight.ops) }
  }
  protected landed() { this.confirmed = this.flight!.ops.reduce(apply, this.confirmed); this.flight = null }
  protected drop() { this.flight = null }
  private read(data: string): Op[] { try { return readOps(JSON.parse(data)) } catch { return [] } }
  protected merge(data: string) { for (const op of this.read(data)) this.theirs.push(...this.remote(op)) }
  protected merged() {
    const ops = this.theirs; this.theirs = []
    const had = this.table.files
    this.table = [...this.flight?.ops ?? [], ...this.queue].reduce(apply, this.confirmed)
    // Ein anderer hat das letzte Bild mit diesen Daten gelöscht, hier wurde es inzwischen noch einmal eingefügt: Daten nachreichen
    const lost = had ? [...usedFiles(this.table)].filter(id => !this.table.files?.[id] && had[id] && !had[id].size) : []
    if (lost.length && this.unsent) { const more = fileOps(had, lost); this.queue = [...this.queue, ...more]; this.table = more.reduce(apply, this.table) }
    if (ops.length) this.o.onRemote?.(ops)
  }
  private remote(op: Op): Op[] {
    const sent = this.flight?.ops ?? [], shown = [...sent, ...this.queue].reduce(bend, bones(this.confirmed))
    const r = rebase(this.confirmed, [sent, this.queue], op)
    if (this.flight) this.flight = { ...this.flight, ops: r.groups[0] }
    this.queue = r.groups[1]
    for (const k of ['undoing', 'redoing'] as const) {
      // Oberster Eintrag zuerst: Jeder gilt auf dem Stand, den der darüber hinterlässt
      let at = [...this[k]].reverse(), t = shown
      for (const o of r.theirs) { at = rebase(t, at, o, true).groups; t = bend(t, o) }
      this[k] = at.reverse().filter(g => g.length)
    }
    this.confirmed = apply(this.confirmed, op)
    return r.theirs
  }
  protected confirmedFile(): Written { return { text: writeTable(this.confirmed) } }
  protected shownFile(): Written { return { text: writeTable(this.table) } }
  protected fold(text: string, steps: string[]): Written { return { text: writeTable(steps.flatMap(s => this.read(s)).reduce(apply, readTable(text, this.o.sheetName))) } }
}
