// [feature:tableformat]
// Was der Anwender mit einer Tabelle (Tabellenbereich) macht: anlegen, erweitern, verkleinern, Überschriften, Summenzeile, berechnete Spalten,
// Filter, Duplikate, Umbenennen, in einen Bereich umwandeln. Jede Funktion liefert Einzelschritte für einen Arbeitsschritt oder den Grund, warum es nicht geht.
import { assign, carryChecks, mapRule } from './checks.ts'
import { compute, detailOf } from './compute.ts'
import { carryConds, mapCond, setCond } from './conds.ts'
import { type Box, isError, keyOf, type Lang, mapRefs, moveFormula, parseKey, parseTab, rewrite, type Value, writeRef } from './formula.ts'
import { boxRange, rangeBox } from './charts.ts'
import { pasteOps } from './grid.ts'
import { fixCell } from './layout.ts'
import { mergesOf, unmergeOps } from './merge.ts'
import { findName, type Name, tabArea, tabBox, validName } from './names.ts'
import { dataOf, filterKey, type FilterSpot, hasHeader, hiddenRows, isTotal, regionAt, sheetSpots, type SortKey, sortOp } from './rows.ts'
import { apply, type Cell, type Content, MAX_COLS, MAX_ROWS, type Op, type Sheet, show, type Style, type Table, targetOf, type Values } from './table.ts'
import { bakedStyles } from './tableLook.ts'
import { DEFAULT_STYLE } from './tableStyles.ts'
import { spotAt, spotOf, spotsOf, type TabSpot } from './tabRows.ts'
import { EDGES, mapName, promised, rangeText, renTab, type TabCol, type TabColPatch, type TabPatch, type TabStep, type TotalCell } from './tabSteps.ts'
import { tabText } from './xlsx/formulas.ts'

/** Warum etwas nicht geht. Die Texte übersetzt die Oberfläche mit t() */
export type Why = 'table' | 'array' | 'edge' | 'head' | 'apart' | 'total' | 'small' | 'name' | 'taken' | 'gone'
export const WHY: Record<Why, string> = {
  table: 'Der Bereich überschneidet sich mit einer anderen Tabelle.',
  array: 'Im Bereich steht das Ergebnis einer Formel, das mehrere Zellen füllt.',
  edge: 'Das Blatt ist zu Ende.',
  head: 'Die Überschriften bleiben in derselben Zeile.',
  apart: 'Der neue Bereich überschneidet sich nicht mit der Tabelle.',
  total: 'In der Zeile für die Summen steht schon etwas.',
  small: 'Eine Tabelle hat mindestens eine Zeile unter den Überschriften.',
  name: 'Ein Name beginnt mit einem Buchstaben oder Unterstrich und enthält keine Leerzeichen. Er darf nicht wie eine Zelle heißen.',
  taken: 'Diesen Namen gibt es schon.',
  gone: 'Die Tabelle gibt es nicht mehr.',
}
export interface Refusal { why: Why }
export const refused = (x: object): x is Refusal => 'why' in x
const no = (why: Why): Refusal => ({ why })

const low = (s: string) => s.toLowerCase(), langOf = (t: Table): Lang => t.lang ?? 'de'
const meet = (a: Box, b: Box) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2
const has = (c: Cell | undefined) => !!c && (c.f !== undefined || c.v !== undefined && c.v !== '')
const sheetOf = (t: Table, id: string) => t.sheets.find(s => s.id === id)!
/** Nichts im Bereich: kein Inhalt, kein Überlauf, keine andere Tabelle */
function free(t: Table, values: Values | null, id: string, b: Box, but?: string): boolean {
  if (b.r1 < 0 || b.c1 < 0 || b.r2 >= MAX_ROWS || b.c2 >= MAX_COLS) return false
  const s = sheetOf(t, id), over = values ? detailOf(values)?.over[id] : undefined
  for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) { const k = keyOf(r, c); if (has(s.cells[k]) || over?.has(k)) return false }
  return !spotsOf(t, id).some(x => x.name !== but && meet(x.box, b))
}
/** Schritte sammeln und den Stand mitführen, auf dem der nächste aufbaut */
class Steps {
  t: Table; readonly ops: Op[] = []
  constructor(t: Table) { this.t = t }
  add(...l: Op[]) { for (const o of l) { this.t = apply(this.t, o); this.ops.push(o) } return this }
  sheet(id: string) { return sheetOf(this.t, id) }
  tab(x: { sheet: { id: string }; name: string }, p?: TabPatch, col?: Record<string, TabColPatch>) { if (p || col && Object.keys(col).length) this.add({ t: 'tab', s: x.sheet.id, n: x.name, ...(p ? { p } : {}), ...(col && Object.keys(col).length ? { col } : {}) }) }
  /** Neue Lage, dazu weitere Angaben. Genannt werden nur die Ränder, die sich ändern: So bleibt erhalten, was gleichzeitig an einem anderen dazukommt */
  size(x: { sheet: { id: string }; name: string }, b: Box, p: TabPatch = {}, col?: Record<string, TabColPatch>) {
    const a = promised(this.t.names?.[x.name]), q: TabPatch = { ...p }
    for (const k of EDGES) if (!a || a[k] !== b[k]) q[k] = b[k]
    this.tab(x, Object.keys(q).length ? q : undefined, col)
  }
  val(id: string, c: Record<string, Content | null>) { if (Object.keys(c).length) this.add({ t: 'val', s: id, c }) }
  style(id: string, c: Record<string, Style | null>) { if (Object.keys(c).length) this.add({ t: 'style', s: id, c }) }
  /** Zellen leeren samt Aussehen, nur wo etwas ist */
  clear(id: string, b: Box) {
    const s = this.sheet(id), val: Record<string, null> = {}, style: Record<string, null> = {}
    for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) { const k = keyOf(r, c), x = s.cells[k]; if (!x) continue; if (Object.keys(x).some(q => q !== 's')) val[k] = null; if (x.s) style[k] = null }
    this.val(id, val); this.style(id, style)
  }
  /** Zellen verschieben: Formeln anderswo folgen */
  move(id: string, b: Box, row: number) {
    const s = this.sheet(id), cells = Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => Array.from({ length: b.c2 - b.c1 + 1 }, (_, j) => s.cells[keyOf(b.r1 + i, b.c1 + j)] ?? null))
    this.add(...pasteOps(this.t, s, { r1: row, r2: row, c1: b.c1, c2: b.c1 }, { text: '', sheet: id, box: b, cells, cut: true }).ops)
  }
  /** Platz für n Zeilen ab at. Läuft daneben eine andere Tabelle durch, rücken nur die Zellen in c1 bis c2 nach unten, sonst das ganze Blatt */
  room(id: string, c1: number, c2: number, at: number, n = 1) {
    const s = this.sheet(id), l = spotsOf(this.t, id), side = l.some(y => (y.box.c2 < c1 || y.box.c1 > c2) && y.box.r1 < at && y.box.r2 >= at)
    let last = at - 1
    if (side) for (const [k, c] of Object.entries(s.cells)) { const p = parseKey(k); if (p.col >= c1 && p.col <= c2 && p.row > last && (has(c) || c.s)) last = p.row }
    const b = { r1: at, r2: last, c1, c2 }, cuts = (y: Box) => meet(y, b) && (y.c1 < c1 || y.c2 > c2)
    if (!side || last + n >= MAX_ROWS || l.some(y => cuts(y.box)) || mergesOf(s).list.some(m => meet(m, b))) this.add({ t: 'ins', s: id, axis: 'row', at, n })
    else if (last >= at) this.move(id, b, at + n)
  }
  /** Bezüge auf alle Zeilen der Tabelle reichen nach dem Anfügen bis zur neuen letzten: in Formeln, Regeln, Namen und Diagrammen. x: Lage davor, to: letzte Datenzeile */
  stretch(x: TabSpot, to: number) {
    const end = String(x.r2 + 1), id = x.sheet.id, own = low(x.sheet.name)
    if (to <= x.r2) return
    const fix = (at: string, line: boolean) => (f: string) => !f.includes(end) || !f.includes(':') ? f : mapRefs(f, r => {
      if (!r.b || low(r.sheet ?? at) !== own || r.a.row == null || r.b.row == null) return r
      const down = r.a.row <= r.b.row, top = down ? r.a.row : r.b.row, low_ = down ? r.b : r.a
      // Eine Formel in der Tabelle, deren Bezug mit der eigenen Zeile wandert, bleibt, etwa eine laufende Summe
      if (low_.row !== x.r2 || top !== x.r1 && top !== x.head || line && !low_.absRow || Math.min(r.a.col, r.b.col) < x.box.c1 || Math.max(r.a.col, r.b.col) > x.box.c2) return r
      return down ? { ...r, b: { ...r.b, row: to } } : { ...r, a: { ...r.a, row: to } }
    })
    for (const s of this.t.sheets) {
      const val: Record<string, Content> = {}, link: Extract<Op, { t: 'link' }>['c'] = {}, inside = (k: string) => { if (s.id !== id) return false; const p = parseKey(k); return p.row >= x.r1 && p.row <= to && p.col >= x.box.c1 && p.col <= x.box.c2 }
      for (const [k, c] of Object.entries(s.cells)) {
        const f = c.f ?? c.x
        if (f === undefined || !f.includes(end) || !f.includes(':')) continue
        const y = fixCell<Content>(c.f !== undefined ? { f: c.f } : { v: c.v, x: c.x }, fix(s.name, inside(k)))
        if (y.f === c.f && y.x === c.x) continue
        val[k] = y; const l = targetOf(c); if (l) link[k] = l
      }
      this.val(s.id, val); if (Object.keys(link).length) this.add({ t: 'link', s: s.id, c: link })
      const rule = fix(s.name, false)
      for (const [k, { on: _, ...r }] of Object.entries(s.checks ?? {})) { const y = mapRule(r, rule); if (y !== r) this.add(...assign(s.id, [], k, y)) }
      const pics = s.id !== id ? [] : Object.entries(s.images ?? {}).flatMap(([k, p]) => { const b = p.ch ? rangeBox(p.ch.src) : null; return p.ch && b && b.r2 === x.r2 && (b.r1 === x.r1 || b.r1 === x.head) && b.c1 >= x.box.c1 && b.c2 <= x.box.c2 ? [[k, { ch: { ...p.ch, src: boxRange({ ...b, r2: to }) } }] as const] : [] })
      if (pics.length) this.add({ t: 'image', s: id, c: Object.fromEntries(pics) })
    }
    const names = Object.entries(this.t.names ?? {}).flatMap(([k, n]) => { if (n.cols) return []; const y = mapName(n, fix('', false)); return y === n ? [] : [[k, y] as const] })
    if (names.length) this.add({ t: 'name', c: Object.fromEntries(names) })
  }
}
/** Wort in der Sprache der Mappe */
const word = (t: Table, de: string, en: string) => langOf(t) === 'de' ? de : en
/** Freier Name für eine neue Tabelle */
export function newTableName(t: Table): string { const w = word(t, 'Tabelle', 'Table'); for (let i = 1; ; i++) if (findName(t.names, w + i) === undefined) return w + i }

// ---------------- Überschriften ----------------

/** Eindeutige, nicht leere Überschriften. firm: Diese Stellen behalten ihren Text, die anderen weichen aus */
function heads(t: Table, texts: string[], firm: boolean[]): string[] {
  const taken = new Set(texts.flatMap((x, i) => firm[i] && x ? [low(x)] : [])), w = word(t, 'Spalte', 'Column')
  return texts.map((x, i) => {
    if (firm[i] && x) return x
    let y = x.slice(0, 255)
    if (!y.trim()) { let n = 1; while (taken.has(low(w + n)) || texts.some(z => low(z) === low(w + n))) n++; y = w + n }
    else for (let n = 2, base = y; taken.has(low(y)); n++) y = base.slice(0, 250) + n
    taken.add(low(y)); return y
  })
}
/** Text einer Überschrift: Zahlen und Formeln werden zu dem, was dort zu sehen ist */
const headText = (t: Table, s: Sheet, r: number, c: number, values: () => Values): string => {
  const k = keyOf(r, c), x = s.cells[k], v: Value | undefined = x?.f !== undefined ? values()[s.id]?.get(k) : x?.v
  return v == null ? '' : typeof v === 'string' ? v : isError(v) ? v.err : show(v, x?.s?.nf, langOf(t))
}
/** Überschriften einer Tabelle in Ordnung bringen. firm: Spalten, die niemand geändert hat */
function fixHeads(q: Steps, name: string, firm: (i: number) => boolean) {
  const x = spotOf(q.t, name)
  if (!x) return
  // Ohne Überschriftenzeile hat trotzdem jede Spalte einen Namen: Die Summenzeile und Formeln nennen ihn
  if (x.head < 0) { const old = x.n.cols!; if (old.some(c => !c)) q.tab(x, undefined, Object.fromEntries(heads(q.t, old, old.map(Boolean)).flatMap((n, i) => n === old[i] ? [] : [[x.box.c1 + i, { n }]]))); return }
  let all: Values | null = null
  const s = x.sheet, old = x.n.cols!, values = () => all ??= compute(q.t), raw = old.map((_, i) => headText(q.t, s, x.head, x.box.c1 + i, values)), now = heads(q.t, raw, raw.map((r, i) => !!r && firm(i)))
  const val: Record<string, Content> = {}, col: Record<string, TabColPatch> = {}, ren: Record<string, string> = {}, single = new Set(old.map(low)).size === old.length
  now.forEach((n, i) => {
    const k = keyOf(x.head, x.box.c1 + i), c = s.cells[k]
    if (c?.f !== undefined || c?.v !== n) val[k] = { v: n }
    if (old[i] !== n) { if (old[i] && single) ren[old[i]] = n; else col[x.box.c1 + i] = { n } }
  })
  q.val(s.id, val)
  if (Object.keys(ren).length) q.add({ t: 'ren', n: name, cols: ren })
  q.tab(x, undefined, col)
}

/** Für Dateien, die eindeutige Überschriften als Text verlangen (Excel): dieselbe Tabelle, wo nötig ausgefüllt */
export function cleanHeads(t: Table): Table {
  const q = new Steps(t)
  for (const x of spotsOf(t)) fixHeads(q, x.name, () => false)
  return q.t
}

/**
 * Was zu Schritten noch gehört, damit die Tabellen stimmen: Überschriften ausfüllen und eindeutig machen, umbenannte in Formeln nachziehen, gelöschte
 * Überschriften- und Summenzeilen, leer gelöschte und ganz gelöschte Tabellen. Leer, wenn keine Tabelle betroffen ist. t: Stand vor den Schritten
 */
export function tableOps(t: Table, ops: Op[]): Op[] {
  if (!Object.values(t.names ?? {}).some(n => n.cols) && !ops.some(o => o.t === 'name')) return []
  if (!ops.some(o => o.t === 'val' || o.t === 'ins' || o.t === 'del' || o.t === 'sort' || o.t === 'tab' || o.t === 'name' || o.t === 'delSheet')) return []
  // Löschen kann Zeilen treffen, an denen die Tabelle hängt: vor jedem Schritt nachsehen
  const lost = new Map<string, { head?: true; total?: true; empty?: true; gone?: true }>()
  let now = t
  for (const o of ops) {
    if (o.t === 'del' || o.t === 'delSheet') for (const x of spotsOf(now, o.s)) {
      const y = lost.get(x.name) ?? {}
      if (o.t === 'delSheet') { if (now.sheets.length > 1) y.gone = true }
      else if (o.axis === 'row') {
        const inside = (r: number) => r >= o.at && r < o.at + o.n
        if (x.head >= 0 && inside(x.head)) y.head = true
        if (x.total >= 0 && inside(x.total)) y.total = true
        if (inside(x.r1) && inside(x.r2)) y.empty = true
      }
      lost.set(x.name, y)
    }
    now = apply(now, o)
    if (o.t === 'ren' && o.to) for (const m of [lost]) { const y = m.get(o.n); if (y) { m.delete(o.n); m.set(o.to, y) } }
  }
  const q = new Steps(now)
  for (const [k, n] of Object.entries(now.names ?? {})) {
    if (!n.cols) continue
    const y = lost.get(k)
    if (y && (y.gone || !promised(n))) { q.add({ t: 'name', c: { [k]: null } }); continue }
    if (y?.head || y?.total) q.tab({ sheet: { id: spotOf(now, k)?.sheet.id ?? '' }, name: k }, { ...(y.head ? { head: false, fb: null } : {}), ...(y.total ? { total: null } : {}) }, y.head ? Object.fromEntries(Object.entries(n.col ?? {}).filter(([, c]) => c.h).map(([i]) => [promised(n)!.c1 + Number(i), { h: null }])) : undefined)
    if (y?.empty) {
      // Von den Daten bleibt eine leere Zeile
      const b = promised(q.t.names![k])!, z = q.t.names![k], first = b.r1 + (z.head === false ? 0 : 1), id = spotOf(q.t, k)!.sheet.id, rows = b.r2 - b.r1 + 1
      if (rows < 1 + (z.head === false ? 0 : 1) + (z.total ? 1 : 0)) {
        if (z.total) q.add({ t: 'ins', s: id, axis: 'row', at: b.r2, n: 1 })
        else { if (!free(q.t, null, id, { ...b, r1: first, r2: first }, k)) q.add({ t: 'ins', s: id, axis: 'row', at: first, n: 1 }); q.size({ sheet: { id }, name: k }, { ...b, r2: first }) }
      }
    }
    // Nur anfassen, was sich an der Überschriftenzeile geändert hat; eine Datei darf anders gespeichert sein
    const x = spotOf(q.t, k), was = t.names?.[k]?.cols ? spotOf(t, k) : null
    if (!x) continue
    if (x.head < 0) { fixHeads(q, k, () => true); continue }
    const text = (z: TabSpot, i: number) => { const c = z.sheet.cells[keyOf(z.head, z.box.c1 + i)]; return JSON.stringify([c?.f, c?.v]) }
    const before = new Map(was && was.head >= 0 ? was.n.cols!.map((c, i) => [low(c), text(was, i)]) : []), kept = x.n.cols!.map((c, i) => !!c && before.get(low(c)) === text(x, i))
    if (kept.some(y => !y)) fixHeads(q, k, i => kept[i])
  }
  return q.ops
}
/** Schritte des Anwenders mit allem, was die Tabellen dazu brauchen */
export const withTables = (t: Table, ops: Op[]): Op[] => [...ops, ...tableOps(t, ops)]

// ---------------- Anlegen ----------------

/** Vorschlag für den Dialog: Bereich um die Zelle oder die Auswahl, und ob die erste Zeile Überschriften sind */
export function proposeTable(t: Table, values: Values, s: Sheet, sel: Box): { box: Box; head: boolean } {
  const vals = values[s.id] ?? new Map<string, Value>()
  let b = sel
  if (sel.r1 === sel.r2 && sel.c1 === sel.c2) b = regionAt(vals, sel.r1, sel.c1) ?? sel
  else {
    // Ganze Spalten und Zeilen enden beim letzten Inhalt
    let r = -1, c = -1
    for (const k of vals.keys()) { const v = vals.get(k); if (v == null || v === '') continue; const m = /^([A-Z]+)(\d+)$/.exec(k)!, row = Number(m[2]) - 1, col = [...m[1]].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1; if (row >= sel.r1 && row <= sel.r2 && col >= sel.c1 && col <= sel.c2) { r = Math.max(r, row); c = Math.max(c, col) } }
    if (sel.r2 >= MAX_ROWS - 1) b = { ...b, r2: Math.max(sel.r1, r) }
    if (sel.c2 >= MAX_COLS - 1) b = { ...b, c2: Math.max(sel.c1, c) }
  }
  const top = Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => vals.get(keyOf(b.r1, b.c1 + i)))
  const head = hasHeader(s, vals, b) || b.r2 > b.r1 && top.every(v => typeof v === 'string' && v !== '') && new Set(top.map(v => low(v as string))).size === top.length
  // Summenzeilen unter der Liste gehören nicht zur vorgeschlagenen Tabelle
  return { box: sel.r1 === sel.r2 && sel.c1 === sel.c2 ? { ...b, r2: dataOf(s, b, head).r2 } : b, head }
}
/** Warum auf diesem Bereich keine Tabelle liegen kann; null: geht. but: diese Tabelle zählt nicht */
export function blocked(t: Table, values: Values, s: Sheet, b: Box, but?: string): Why | null {
  if (b.r1 < 0 || b.c1 < 0 || b.r2 >= MAX_ROWS || b.c2 >= MAX_COLS) return 'edge'
  if (spotsOf(t, s.id).some(x => x.name !== but && meet(x.box, b))) return 'table'
  return [...detailOf(values)?.spill[s.id]?.values() ?? []].some(x => meet(x, b)) ? 'array' : null
}
export interface Made { ops: Op[]; name: string; /** Lage danach */ box: Box; /** Verbundene Zellen wurden dafür getrennt */ merged: boolean }
/** Tabelle anlegen. head: Die erste Zeile sind Überschriften, sonst kommt eine Zeile darüber hinzu. style: Vorlage, null: ohne */
export function createTable(t: Table, values: Values, s: Sheet, sel: Box, o: { head: boolean; style?: string | null }): Made | Refusal {
  const why = blocked(t, values, s, sel)
  if (why) return no(why)
  const q = new Steps(t), id = s.id, name = newTableName(t)
  let b = { ...sel }, some = false
  for (let r = b.r1; !some && r <= b.r2; r++) for (let c = b.c1; !some && c <= b.c2; c++) some = has(s.cells[keyOf(r, c)])
  const merged = mergesOf(s).list.some(m => meet(m, b))
  if (merged) q.add(...unmergeOps(s, b))
  // Eine leere Fläche wird genau so groß Tabelle, wie sie markiert ist
  if (!o.head && some) {
    if (free(q.t, values, id, { ...b, r1: b.r1 - 1, r2: b.r1 - 1 }) && !s.merges?.[keyOf(b.r1 - 1, b.c1)]) b = { ...b, r1: b.r1 - 1 }
    else { q.add({ t: 'ins', s: id, axis: 'row', at: b.r1, n: 1 }); b = { ...b, r2: b.r2 + 1 } }
  } else if (b.r1 === b.r2) {
    if (b.r2 + 1 >= MAX_ROWS) return no('edge')
    if (!free(q.t, values, id, { ...b, r1: b.r2 + 1, r2: b.r2 + 1 })) q.add({ t: 'ins', s: id, axis: 'row', at: b.r2 + 1, n: 1 })
    b = { ...b, r2: b.r2 + 1 }
  }
  const n: Name = { f: rangeText(s.name, b), cols: Array.from({ length: b.c2 - b.c1 + 1 }, () => ''), fb: true, ts: o.style === null ? { rs: true } : { n: o.style ?? DEFAULT_STYLE, rs: true } }
  // Ein Filter des Blatts auf derselben Überschriftenzeile gehört jetzt der Tabelle
  const f = q.sheet(id).filter
  if (f && meet({ r1: f.r, r2: Math.max(f.r2, f.r), c1: f.c1, c2: f.c2 }, b)) {
    const same = f.r === b.r1 && f.c1 >= b.c1 && f.c2 <= b.c2, col = Object.fromEntries(Object.entries(same ? f.hide ?? {} : {}).map(([c, h]): [string, TabCol] => [String(Number(c) - b.c1), { h }]))
    if (Object.keys(col).length) n.col = col
    q.add({ t: 'filter', s: id, f: null })
  }
  q.add({ t: 'name', c: { [name]: n } })
  // Steht gleich darunter noch etwas, gehört es nicht dazu
  if ((tabBox(q.t, name, isTotal)?.b.r2 ?? b.r2) > b.r2) q.tab({ sheet: s, name }, { fix: true })
  fixHeads(q, name, () => false)
  q.add(...tableOps(t, q.ops))
  return { ops: q.ops, name, box: b, merged }
}

// ---------------- Erweitern ----------------

const TOTAL = /^\s*(?:(?:gesamt|zwischen)?summe|gesamt(?:betrag)?|insgesamt|ergebnis|(?:grand |sub)?total|sum|average|mittelwert|durchschnitt|anzahl|count)\b/i
/** Formel einer berechneten Spalte und eine Zeile, in der sie steht: die häufigste, einzelne Zellen dürfen abweichen. null: keine Formel mehr da */
export function columnLine(s: Sheet, x: TabSpot, c: number): { f: string; r: number } | null {
  const seen = new Map<string, { f: string; r: number; n: number }>(), text = (r: number) => { const f = s.cells[keyOf(r, c)]?.f; return f === undefined ? undefined : moveFormula(f, x.r1 - r, 0) }
  let left = 200, best: { f: string; r: number; n: number } | null = null
  for (let r = x.r2; r >= x.r1 && left; r--) { const k = text(r); if (k === undefined) continue; left--; const y = seen.get(k) ?? { f: '', r, n: 0 }; seen.set(k, { f: s.cells[keyOf(r, c)]!.f!, r, n: y.n + 1 }) }
  // Gleich oft: die weiter oben, die Ausnahme steht eher in der zuletzt bearbeiteten Zeile
  for (const y of seen.values()) if (!best || y.n > best.n || y.n === best.n && y.r < best.r) best = y
  const f = s.cells[keyOf(x.r1, c)]?.f
  return best && (f !== undefined && f === text(best.r) ? { f, r: x.r1 } : { f: best.f, r: best.r })
}
/** Formel, die eine neue Zeile unter from bekommt; undefined: keine durchgehende */
function lineFormula(s: Sheet, x: TabSpot, from: number, c: number): string | undefined {
  const f = s.cells[keyOf(from, c)]?.f
  if (x.n.col?.[c - x.box.c1]?.k) { const l = columnLine(s, x, c); return l ? moveFormula(l.f, from - l.r, 0) : undefined }
  if (f === undefined || from - 1 < x.r1) return f
  const up = s.cells[keyOf(from - 1, c)]?.f
  return up !== undefined && moveFormula(up, 1, 0) === f ? f : undefined
}
/** Neue Zeilen r1 bis r2 wie die Zeile from: Formeln, eigenes Format, Eingaberegeln, bedingte Formatierung. Vorhandenes bleibt */
function fillRows(q: Steps, name: string, from: number, r1: number, r2: number) {
  const x = spotOf(q.t, name)
  if (!x || r2 < r1 || from < x.r1) return
  const s = x.sheet, val: Record<string, Content> = {}, style: Record<string, Style> = {}
  for (let c = x.box.c1; c <= x.box.c2; c++) {
    const f = lineFormula(s, x, from, c), look = s.cells[keyOf(from, c)]?.s
    for (let r = r1; r <= r2; r++) {
      const k = keyOf(r, c), now = s.cells[k]
      if (f !== undefined && !has(now)) val[k] = { f: moveFormula(f, r - from, 0) }
      const add = Object.entries(look ?? {}).filter(([p]) => !Object.hasOwn(now?.s ?? {}, p))
      if (add.length) style[k] = Object.fromEntries(add) as Style
    }
  }
  q.val(s.id, val); q.style(s.id, style)
  const b = { r1, r2, c1: x.box.c1, c2: x.box.c2 }, src = (_: number, c: number) => ({ row: from, col: c })
  q.add(...carryChecks(q.sheet(s.id), b, q.sheet(s.id), src)); q.add(...carryConds(q.sheet(s.id), b, q.sheet(s.id), src))
}
/**
 * In box wurde mit ops getippt oder eingefügt: Beginnt das direkt unter oder rechts neben einer Tabelle, gehört es ab jetzt dazu. Ersetzt continueOps.
 * Ausnahmen: Summenzeile, Summen und ihre Beschriftung, schon belegte Nachbarzellen, andere Tabellen. t: Stand vor den Schritten
 */
export function growOps(t: Table, id: string, box: Box, ops: Op[]): Op[] {
  for (const x of spotsOf(t, id)) {
    // Die Tabelle selbst wurde verschoben
    if (ops.some(o => o.t === 'name' && Object.hasOwn(o.c, x.name))) continue
    const b = x.box, down = box.r1 >= b.r1 && box.r1 <= b.r2 + 1 && box.r2 > b.r2 && box.c1 >= b.c1 && box.c1 <= b.c2, right = box.c1 >= b.c1 && box.c1 <= b.c2 + 1 && box.c2 > b.c2 && box.r1 >= b.r1 && box.r1 <= b.r2 + (down ? 1 : 0)
    if (!down && !right) continue
    const s = x.sheet
    if (down) {
      if (x.total >= 0) continue
      const next = ops.reduce(apply, t), now = sheetOf(next, id), one = box.r1 === box.r2 && box.c1 === box.c2 ? now.cells[keyOf(box.r1, box.c1)] : undefined
      if (box.r1 === b.r2 + 1 && box.r1 === box.r2 && isTotal(now, box.r1, b.c1, b.c2)) continue
      const empty = Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => !has(s.cells[keyOf(b.r2 + 1, b.c1 + i)])).every(Boolean)
      if (!empty || !Array.from({ length: box.c2 - box.c1 + 1 }, (_, i) => has(now.cells[keyOf(b.r2 + 1, box.c1 + i)])).some(Boolean)) continue
      // „Summe“ unter der letzten Zeile ist der Anfang einer eigenen Summenzeile
      if (typeof one?.v === 'string' && TOTAL.test(one.v)) return [{ t: 'tab', s: id, n: x.name, p: { fix: true } }]
    }
    const to: Box = { ...b, r2: down ? box.r2 : b.r2, c2: right ? box.c2 : b.c2 }
    if (to.r2 >= MAX_ROWS || to.c2 >= MAX_COLS) continue
    // Was vorher schon daneben stand, gehört nicht dazu
    if (right) { const side: Box = { ...to, c1: b.c2 + 1 }; if (!free(t, null, id, side, x.name)) { if (!down) continue; to.c2 = b.c2 } }
    if (down && spotsOf(t, id).some(y => y.name !== x.name && meet(y.box, to))) continue
    if (to.r2 === b.r2 && to.c2 === b.c2) continue
    const q = new Steps(ops.reduce(apply, t))
    q.size(x, to, x.n.fix && to.r2 > b.r2 ? { fix: null } : {})
    if (x.n.fix && to.r2 > b.r2 && (tabBox(q.t, x.name, isTotal)?.b.r2 ?? 0) > to.r2) q.tab(x, { fix: true })
    q.stretch(x, to.r2); fillRows(q, x.name, b.r2, b.r2 + 1, to.r2)
    // Neue Überschriften sehen aus wie die daneben
    const look = x.head >= 0 ? s.cells[keyOf(x.head, b.c2)]?.s : undefined, style: Record<string, Style> = {}
    if (look) for (let c = b.c2 + 1; c <= to.c2; c++) { const k = keyOf(x.head, c); if (!q.sheet(id).cells[k]?.s) style[k] = look }
    q.style(id, style)
    return q.ops
  }
  return []
}
/** Getipptes oder Eingefügtes mit allem, was dazugehört: mitwachsende Tabelle und Überschriften */
export const editOps = (t: Table, id: string, box: Box, ops: Op[]): Op[] => withTables(t, [...ops, ...growOps(t, id, box, ops)])

/** Tab in der letzten Zelle: eine Zeile anhängen (count: mehrere), eine Summenzeile rückt nach unten. row: erste neue Zeile */
export function addRow(t: Table, values: Values, name: string, count = 1): { ops: Op[]; row: number } | Refusal {
  const x = spotOf(t, name)
  if (!x) return no('gone')
  const q = new Steps(t), { box: b } = x, id = x.sheet.id, below = { ...b, r1: b.r2 + 1, r2: b.r2 + count }, row = x.r2 + 1
  if (below.r2 >= MAX_ROWS) return no('edge')
  const open = free(t, values, id, below, name)
  if (x.total >= 0) {
    if (open) q.move(id, { ...b, r1: x.total }, x.total + count); else q.room(id, b.c1, b.c2, x.total, count)
  } else if (!open) q.room(id, b.c1, b.c2, below.r1, count)
  q.size(x, { ...b, r2: b.r2 + count }); q.stretch(x, x.r2 + count)
  fillRows(q, name, x.r2, row, row + count - 1)
  q.add(...tableOps(t, q.ops))
  return { ops: q.ops, row }
}
/**
 * Eingefügte Zeilen und Spalten (ops, darin das Einfügen von n ab at) gehen in der Tabelle weiter: Formeln, Format und Regeln der Nachbarzeile. name: Diese
 * Tabelle nimmt sie auch an ihrem Rand auf
 */
export function insertOps(t: Table, id: string, axis: 'row' | 'col', at: number, n: number, ops: Op[], name?: string): Op[] {
  const q = new Steps(t)
  q.add(...ops)
  for (const x of spotsOf(t, id)) {
    const { box: b } = x, mine = x.name === name, grow = (p: Partial<Box>) => q.size(x, { ...b, ...p })
    if (axis === 'col') { if (mine && at === b.c2 + 1) grow({ c2: b.c2 + n }); else if (mine && at === b.c1) grow({ c2: b.c2 + n }); continue }
    const under = at === x.r2 + 1 && x.total < 0, over = at === x.r1 && x.head < 0
    if (at < x.r1 || at > x.r2 + 1 || (under || over) && !mine) continue
    if (under || over) grow({ r2: b.r2 + n })
    if (under) q.stretch(x, x.r2 + n)
    fillRows(q, x.name, at > x.r1 ? at - 1 : at + n, at, at + n - 1)
  }
  q.add(...tableOps(t, q.ops))
  return q.ops
}
/**
 * Berechnete Spalte: Steht in einer Datenzelle eine neue Formel und ist die Spalte sonst leer oder durchgehend berechnet, gilt sie für alle Zeilen.
 * Eigener Arbeitsschritt, damit sich das Ausfüllen allein zurücknehmen lässt. t, values: Stand nach der Eingabe
 */
export function calcOps(t: Table, values: Values, id: string, row: number, col: number): Op[] {
  const x = spotAt(spotsOf(t, id), row, col), k = keyOf(row, col), f = x?.sheet.cells[k]?.f
  if (!x || f === undefined || row < x.r1 || row > x.r2 || x.r1 === x.r2 || detailOf(values)?.spill[id]?.has(k)) return []
  const s = x.sheet, val: Record<string, Content> = {}, known = !!x.n.col?.[col - x.box.c1]?.k
  let base: { f: string; r: number } | null = null
  for (let r = x.r1; r <= x.r2; r++) {
    if (r === row) continue
    const key = keyOf(r, col), c = s.cells[key]
    if (has(c)) {
      if (!known || c.f === undefined) return []
      if (base && moveFormula(base.f, r - base.r, 0) !== c.f) return []
      base ??= { f: c.f, r }
    }
    const g = moveFormula(f, r - row, 0)
    if (c?.f !== g) val[key] = { f: g }
  }
  if (!Object.keys(val).length && known) return []
  const q = new Steps(t)
  q.val(id, val); if (!known) q.tab(x, undefined, { [col]: { k: true } })
  return q.ops
}

// ---------------- Summenzeile ----------------

/** Auswahl in der Summenzeile, in der Reihenfolge des Menüs; n: Funktion von TEILERGEBNIS, 0: ohne */
export const TOTAL_FNS: { n: number; name: string }[] = [{ n: 0, name: 'Ohne' }, { n: 101, name: 'Mittelwert' }, { n: 103, name: 'Anzahl' }, { n: 102, name: 'Anzahl Zahlen' }, { n: 104, name: 'Maximum' }, { n: 105, name: 'Minimum' }, { n: 109, name: 'Summe' }, { n: 107, name: 'Standardabweichung (Stichprobe)' }, { n: 110, name: 'Varianz (Stichprobe)' }]
export const totalFormula = (name: string, col: string, n: number) => `SUBTOTAL(${n},${tabText({ tab: name, parts: [], from: col, to: null })})`
/** Gewählte Funktion einer Summenzelle: Nummer, 0 ohne, null eigene Formel oder Text */
export function totalFn(t: Table, name: string, col: number): number | null {
  const x = spotOf(t, name), c = x && x.total >= 0 ? x.sheet.cells[keyOf(x.total, col)] : undefined
  if (!x || !has(c)) return 0
  const m = /^SUBTOTAL\((\d+),(.*)\)$/i.exec(c!.f ?? '')
  try { const r = m ? parseTab(m[2]) : null; return r && low(r.tab) === low(name) && !r.parts.length && r.to == null && low(r.from ?? '') === low(x.n.cols![col - x.box.c1] ?? '') && TOTAL_FNS.some(y => y.n === Number(m![1])) ? Number(m![1]) : null } catch { return null }
}
export function setTotal(t: Table, name: string, col: number, n: number): Op[] {
  const q = new Steps(t)
  if (n && t.names?.[name]?.cols?.some(c => !c)) fixHeads(q, name, () => true)
  const x = spotOf(q.t, name)
  if (!x || x.total < 0) return []
  const k = keyOf(x.total, col), nf = n && n !== 102 && n !== 103 ? x.sheet.cells[keyOf(x.r2, col)]?.s?.nf : undefined
  return [...q.ops, { t: 'val', s: x.sheet.id, c: { [k]: n ? { f: totalFormula(name, x.n.cols![col - x.box.c1], n) } : null } }, ...(nf && !x.sheet.cells[k]?.s?.nf ? [{ t: 'style', s: x.sheet.id, c: { [k]: { nf } } } as Op] : [])]
}
/** Summenzeile ein- oder ausschalten; was in ihr stand, kommt beim nächsten Einschalten zurück */
export function totalOps(t: Table, values: Values, name: string, on: boolean): { ops: Op[] } | Refusal {
  const q = new Steps(t)
  if (on && t.names?.[name]?.cols?.some(c => !c)) fixHeads(q, name, () => true)
  const x = spotOf(q.t, name)
  if (!x) return no('gone')
  const { box: b, n, sheet: s } = x, id = s.id, width = b.c2 - b.c1 + 1
  if (on === x.total >= 0) return { ops: [] }
  if (!on) {
    const col: Record<string, TabColPatch> = {}
    for (let i = 0; i < width; i++) { const c = s.cells[keyOf(x.total, b.c1 + i)], v = c?.f !== undefined ? { f: c.f } : typeof c?.v === 'string' || typeof c?.v === 'number' ? { v: c.v } : {}, y: TotalCell = { ...v, ...(c?.s ? { s: c.s } : {}),
    }; if (Object.keys(y).length) col[b.c1 + i] = { t: y } }
    q.clear(id, { ...b, r1: x.total }); q.size(x, { ...b, r2: b.r2 - 1 }, { total: null }, col)
    // Steht unter der Summenzeile noch etwas, liegt dazwischen jetzt die leere Zeile
    return { ops: q.ops }
  }
  const row = b.r2 + 1, box = { ...b, r2: row }
  if (row >= MAX_ROWS) return no('edge')
  // Eine von Hand geschriebene Summe direkt darunter wird die Summenzeile
  if (isTotal(s, row, b.c1, b.c2) && !spotsOf(t, id).some(y => y.name !== name && meet(y.box, box))) { q.size(x, box, { total: true, fix: null }); return { ops: q.ops } }
  if (!free(t, values, id, { ...b, r1: row, r2: row }, name)) q.room(id, b.c1, b.c2, row)
  const val: Record<string, Content> = {}, style: Record<string, Style> = {}, col: Record<string, TabColPatch> = {}, kept = Object.values(n.col ?? {}).some(c => c.t)
  for (let i = 0; i < width; i++) {
    const k = keyOf(row, b.c1 + i), y = n.col?.[i]?.t
    if (y) { if (y.f !== undefined) val[k] = { f: y.f }; else if (y.v !== undefined) val[k] = { v: y.v,
    }; if (y.s) style[k] = y.s; col[b.c1 + i] = { t: null } }
    else if (!kept && i === width - 1) {
      let number = false
      for (let r = x.r1; !number && r <= x.r2; r++) number = typeof values[id]?.get(keyOf(r, b.c1 + i)) === 'number' && s.cells[keyOf(r, b.c1 + i)]?.s?.nf?.k !== 'date'
      val[k] = { f: totalFormula(name, n.cols![i], number ? 109 : 103) }
      const nf = number ? s.cells[keyOf(x.r2, b.c1 + i)]?.s?.nf : undefined; if (nf) style[k] = { nf }
    } else if (!kept && !i) val[k] = { v: word(t, 'Ergebnis', 'Total') }
  }
  q.size(x, box, { total: true, ...(n.fix ? { fix: null } : {}) }, col); q.val(id, val); q.style(id, style)
  q.add(...tableOps(t, q.ops).filter(o => !(o.t === 'tab' && o.n === name)))
  return { ops: q.ops }
}
/** Überschriften ein- oder ausblenden. Ausgeblendet behält die Tabelle ihre Spaltennamen, die Filterknöpfe entfallen */
export function headOps(t: Table, values: Values, name: string, on: boolean): { ops: Op[] } | Refusal {
  const x = spotOf(t, name)
  if (!x) return no('gone')
  const q = new Steps(t), { box: b, n, sheet: s } = x, id = s.id
  if (on === x.head >= 0) return { ops: [] }
  if (!on) {
    q.size(x, { ...b, r1: b.r1 + 1 }, { head: false, fb: null }, Object.fromEntries(Object.entries(n.col ?? {}).filter(([, c]) => c.h).map(([i]) => [b.c1 + Number(i), { h: null }])))
    q.clear(id, { ...b, r2: b.r1 })
    return { ops: q.ops }
  }
  let row = b.r1 - 1, end = b.r2
  if (!free(t, values, id, { ...b, r1: row, r2: row }, name)) { row = b.r1; end = b.r2 + 1; if (end >= MAX_ROWS) return no('edge'); q.add({ t: 'ins', s: id, axis: 'row', at: row, n: 1 }) }
  const names = heads(t, n.cols!, n.cols!.map(() => false))
  q.val(id, Object.fromEntries(names.map((c, i) => [keyOf(row, b.c1 + i), { v: c }])))
  q.size(x, { ...b, r1: row, r2: end }, { head: true, fb: true })
  q.add(...tableOps(t, q.ops))
  return { ops: q.ops }
}

// ---------------- Größe, Duplikate, Umwandeln ----------------

/** Größe ändern (Dialog, Griff an der Ecke). to: neuer Bereich mit Überschriften und Summenzeile */
export function resizeOps(t: Table, values: Values, name: string, to: Box): { ops: Op[]; merged: boolean } | Refusal {
  const x = spotOf(t, name)
  if (!x) return no('gone')
  const { box: b, sheet: s, n } = x, id = s.id
  if (to.r1 === b.r1 && to.r2 === b.r2 && to.c1 === b.c1 && to.c2 === b.c2) return { ops: [], merged: false }
  if (x.head >= 0 && to.r1 !== x.head) return no('head')
  if (!meet(to, b)) return no('apart')
  if (to.r2 - to.r1 + 1 < 1 + (x.head >= 0 ? 1 : 0) + (x.total >= 0 ? 1 : 0)) return no('small')
  const why = blocked(t, values, s, to, name)
  if (why) return no(why)
  const q = new Steps(t), merged = mergesOf(s).list.some(m => meet(m, to))
  if (merged) q.add(...unmergeOps(s, to))
  // Kleiner: Die Summenzeile rückt nach oben, die Zeilen darunter stehen danach unter der Tabelle
  if (x.total >= 0 && to.r2 < x.total) q.add({ t: 'sort', s: id, r: to.r2, c1: b.c1, c2: b.c2, from: Array.from({ length: x.total - to.r2 + 1 }, (_, i) => i ? i - 1 : x.total - to.r2) })
  else if (x.total >= 0 && to.r2 > x.total) {
    if (!free(t, values, id, { ...to, c1: Math.min(b.c1, to.c1), c2: Math.max(b.c2, to.c2), r1: to.r2 }, name)) return no('total')
    q.move(id, { ...b, r1: x.total }, to.r2)
  }
  q.size(x, to, n.fix ? { fix: null } : {})
  if ((tabBox(q.t, name, isTotal)?.b.r2 ?? to.r2) > to.r2) q.tab(x, { fix: true })
  const end = to.r2 - (x.total >= 0 ? 1 : 0)
  if (end > x.r2) { q.stretch(x, end); fillRows(q, name, x.r2, x.r2 + 1, end) }
  q.add(...tableOps(t, q.ops))
  return { ops: q.ops, merged }
}
/** Zeilen mit gleichen Werten in diesen Spalten (Spalten des Blatts) entfernen, die erste bleibt. Groß- und Kleinschreibung zählt nicht, ausgefilterte Zeilen zählen mit */
export function duplicateOps(t: Table, values: Values, name: string, cols: number[]): { ops: Op[]; removed: number; left: number } | Refusal {
  const x = spotOf(t, name)
  if (!x) return no('gone')
  const vals = values[x.sheet.id], id = x.sheet.id, seen = new Set<string>(), keep: number[] = [], away: number[] = [], { box: b } = x
  for (let r = x.r1; r <= x.r2; r++) { const k = JSON.stringify(cols.map(c => low(filterKey(vals?.get(keyOf(r, c)))))); if (seen.has(k)) away.push(r - x.r1); else { seen.add(k); keep.push(r - x.r1) } }
  if (!away.length || !cols.length) return { ops: [], removed: 0, left: x.r2 - x.r1 + 1 }
  const q = new Steps(t), from = [...keep, ...away]
  if (from.some((v, i) => v !== i)) q.add({ t: 'sort', s: id, r: x.r1, c1: b.c1, c2: b.c2, from })
  const end = x.r1 + keep.length - 1
  q.clear(id, { ...b, r1: end + 1, r2: x.r2 })
  const notes = Object.keys(q.sheet(id).comments ?? {}).filter(k => { const p = parseKey(k); return p.row > end && p.row <= x.r2 && p.col >= b.c1 && p.col <= b.c2 })
  if (notes.length) q.add({ t: 'comment', s: id, c: Object.fromEntries(notes.map(k => [k, null])) })
  if (x.total >= 0) q.move(id, { ...b, r1: x.total }, end + 1)
  q.size(x, { ...b, r2: end + (x.total >= 0 ? 1 : 0) })
  return { ops: q.ops, removed: away.length, left: keep.length }
}
/** Verweise auf die Tabelle in gewöhnliche Bezüge umschreiben. at: Zelle der Formel, für [@Ort] */
function plainRefs(t: Table, name: string, f: string, at: { sheet: Sheet; row: number; col: number } | null): string {
  if (!f.includes('[') && !low(f).includes(low(name))) return f
  const own = at && spotAt(spotsOf(t, at.sheet.id), at.row, at.col)?.name === name
  try {
    return rewrite(f, 'en', (k, s) => {
      if (k !== 'tab' && !(k === 'name' && low(s) === low(name))) return undefined
      const x = k === 'tab' ? parseTab(s) : { tab: s, parts: [], from: null, to: null }
      if (x.tab ? low(x.tab) !== low(name) : !own) return undefined
      const a = tabArea(t, { ...x, tab: name }, y => tabBox(t, y, isTotal), at)
      if (typeof a === 'string') return a
      const line = x.parts.includes('this row'), e = (row: number, col: number) => ({ row, col, absCol: true, absRow: !line }), { box: b } = a, one = b.r1 === b.r2 && b.c1 === b.c2
      return writeRef({ sheet: at && low(at.sheet.name) === low(a.sheet) ? null : a.sheet, a: e(b.r1, b.c1), b: one ? null : e(b.r2, b.c2) })
    })
  } catch { return f }
}
/** In einen gewöhnlichen Bereich umwandeln: Das Aussehen steht danach in den Zellen, Formeln nennen Zellen statt Spaltennamen */
export function toRangeOps(t: Table, values: Values, name: string): Op[] {
  const x = spotOf(t, name)
  if (!x) return []
  // Der Filter der Tabelle entfällt, seine Zeilen sind danach wieder zu sehen
  const q = new Steps(t), open = filterButtonOps(t, name, false).reduce(apply, t)
  q.style(x.sheet.id, bakedStyles(t, x.sheet, hiddenRows(open, values)[x.sheet.id], [name]))
  for (const s of t.sheets) {
    const val: Record<string, Content> = {}
    for (const [k, c] of Object.entries(s.cells)) if (c.f !== undefined) { const m = /^([A-Z]+)(\d+)$/.exec(k)!, f = plainRefs(t, name, c.f, { sheet: s, row: Number(m[2]) - 1, col: [...m[1]].reduce((n, y) => n * 26 + y.charCodeAt(0) - 64, 0) - 1 }); if (f !== c.f) val[k] = { f } }
    q.val(s.id, val)
    const fix = (f: string) => plainRefs(t, name, f, { sheet: s, row: -1, col: -1 })
    for (const [id, { on: _, ...rule }] of Object.entries(s.checks ?? {})) { const to = mapRule(rule, fix); if (to !== rule) q.add(...assign(s.id, [], id, to)) }
    for (const [id, c] of Object.entries(s.conds ?? {})) { const to = mapCond(c, fix); if (to !== c) q.add(setCond(s.id, id, to)) }
  }
  const names = Object.entries(t.names ?? {}).flatMap(([k, n]) => { if (k === name) return []; const y = mapName(n, f => plainRefs(t, name, f, null)); return y === n ? [] : [[k, y] as const] })
  q.add({ t: 'name', c: { ...Object.fromEntries(names), [name]: null } })
  return q.ops
}

// ---------------- Name, Aussehen, Filter ----------------

export function renameTable(t: Table, name: string, to: string): { ops: Op[] } | Refusal {
  const n = to.trim(), other = findName(t.names, n)
  if (n === name) return { ops: [] }
  if (!t.names?.[name]?.cols) return no('gone')
  return !validName(n) ? no('name') : other !== undefined && other !== name ? no('taken') : { ops: [{ t: 'ren', n: name, to: n }] }
}
/** Vorlage und Schalter. n null: ohne Vorlage, die Schalter bleiben */
export function styleOps(t: Table, name: string, patch: { n?: string | null; rs?: boolean; cs?: boolean; fc?: boolean; lc?: boolean }): Op[] {
  const x = spotOf(t, name)
  if (!x) return []
  const { n, x: own, ...flags } = x.n.ts ?? {}, ts: NonNullable<Name['ts']> = { ...flags }
  if (patch.n !== null) { const to = patch.n ?? n; if (to) { ts.n = to; const l = own && to === n ? own : Object.values(t.names!).find(y => y.ts?.x && y.ts.n === to)?.ts?.x; if (l) ts.x = l } }
  for (const k of ['rs', 'cs', 'fc', 'lc'] as const) if (patch[k] === true) ts[k] = true; else if (patch[k] === false) delete ts[k]
  return [{ t: 'tab', s: x.sheet.id, n: name, p: { ts } }]
}
/** Eigene Vorlagen der Mappe, für die Auswahl */
export const ownTableStyles = (t: Table): { n: string; x: NonNullable<NonNullable<Name['ts']>['x']> }[] => [...new Map(Object.values(t.names ?? {}).flatMap(n => n.ts?.n && n.ts.x ? [[n.ts.n, { n: n.ts.n, x: n.ts.x }] as const] : [])).values()]

/** Alle Filter eines Blatts: die seiner Tabellen und der eigene */
export function filterSpots(t: Table, values: Values, s: Sheet): FilterSpot[] {
  const out: FilterSpot[] = []
  for (const x of spotsOf(t, s.id)) if (x.n.fb && x.head >= 0) {
    const hide = Object.fromEntries(Object.entries(x.n.col ?? {}).flatMap(([i, c]) => c.h ? [[String(x.box.c1 + Number(i)), c.h]] : [])), step = (col: TabStep['col']): Op => ({ t: 'tab', s: s.id, n: x.name, col })
    out.push({ tab: x.name, head: x.head, r1: x.r1, r2: x.r2, c1: x.box.c1, c2: x.box.c2, hide, set: (c, h) => step({ [c]: { h: h?.length ? h : null } }), clear: () => Object.keys(hide).length ? [step(Object.fromEntries(Object.keys(hide).map(c => [c, { h: null }])))] : [] })
  }
  out.push(...sheetSpots(s, values[s.id] ?? new Map()))
  return out
}
/** Filterknöpfe der Tabelle ein- oder ausschalten; aus: alle Zeilen sind wieder zu sehen */
export function filterButtonOps(t: Table, name: string, on: boolean): Op[] {
  const x = spotOf(t, name)
  if (!x || x.head < 0 || !!x.n.fb === on) return []
  const col = Object.fromEntries(Object.entries(x.n.col ?? {}).filter(([, c]) => c.h).map(([i]) => [x.box.c1 + Number(i), { h: null }]))
  return [{ t: 'tab', s: x.sheet.id, n: name, p: { fb: on ? true : null }, ...(!on && Object.keys(col).length ? { col } : {}) }]
}
/** Daten der Tabelle sortieren, ohne Überschriften und Summenzeile; null: schon in dieser Reihenfolge */
export function sortTableOp(t: Table, values: Values, name: string, keys: SortKey[]): Op | null {
  const x = spotOf(t, name)
  return x && sortOp(x.sheet, values[x.sheet.id], { r1: x.r1, r2: x.r2, c1: x.box.c1, c2: x.box.c2 }, keys, langOf(t))
}
/** Zellen verbinden geht nicht, wo eine Tabelle liegt */
export const canMerge = (t: Table, s: Sheet, b: Box): boolean => !spotsOf(t, s.id).some(x => meet(x.box, b))
/** Tabellen eines Blatts auf seine Kopie übertragen. Mit den Schritten des Kopierens in einem Arbeitsschritt; t: Stand mit der Kopie */
export function copyTables(t: Table, from: string, to: string): Op[] {
  const q = new Steps(t)
  for (const x of spotsOf(t, from)) {
    const name = newTableName(q.t), s = q.sheet(to), val: Record<string, Content> = {}, step = { t: 'ren' as const, n: x.name, to: name }
    q.add({ t: 'name', c: { [name]: { ...mapName(x.n, f => renTab(f, step, false)), f: rangeText(s.name, x.box) } } })
    for (const [k, c] of Object.entries(s.cells)) if (c.f !== undefined) { const f = renTab(c.f, step, false); if (f !== c.f) val[k] = { f } }
    q.val(to, val)
  }
  return q.ops
}
/** Eine ganze Tabelle wurde kopiert und bei box eingefügt: Dort liegt jetzt eine zweite mit eigenem Namen. t: Stand nach dem Einfügen; from: die kopierte */
export function copiedTable(t: Table, from: TabSpot, to: string, box: Box): Op[] {
  const q = new Steps(t), s = q.sheet(to), name = newTableName(t), step = { t: 'ren' as const, n: from.name, to: name }, val: Record<string, Content> = {}
  if (spotsOf(t, to).some(x => meet(x.box, box))) return []
  const { fix: _, ...n } = mapName(from.n, f => renTab(f, step, false))
  q.add({ t: 'name', c: { [name]: { ...n, f: rangeText(s.name, box) } } })
  for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) { const k = keyOf(r, c), f = s.cells[k]?.f; if (f === undefined) continue; const y = renTab(f, step, false); if (y !== f) val[k] = { f: y } }
  q.val(to, val)
  if ((tabBox(q.t, name, isTotal)?.b.r2 ?? 0) > box.r2) q.tab({ sheet: s, name }, { fix: true })
  return q.ops
}
/** Eingefügtes (box), das über die Summenzeile einer Tabelle reicht: vorher Zeilen für die Daten schaffen. null: nicht betroffen */
export function roomForPaste(t: Table, values: Values, id: string, box: Box): { ops: Op[] } | Refusal | null {
  const x = spotsOf(t, id).find(y => y.total >= 0 && box.r2 >= y.total && box.r1 >= y.box.r1 && box.r1 <= y.r2 && box.c1 <= y.box.c2 && box.c2 >= y.box.c1)
  return x ? addRow(t, values, x.name, box.r2 - x.r2) : null
}
// [/feature:tableformat]
