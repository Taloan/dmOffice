// [feature:xlsxprint]
// Gliederung (Gruppen von Zeilen und Spalten) und Druckeinstellungen eines Blatts. Beides stammt aus Excel-Dateien, geht beim Speichern wieder hinaus
// und wandert beim Einfügen und Löschen von Zeilen und Spalten mit. Reine Rechnung, angewendet in table.ts.
import { hideOps, hiddenSet, type Span } from './hide.ts'
import { shiftIndex, shiftSpan } from './layout.ts'
import { MAX_COLS, MAX_ROWS, type Op, type Sheet } from './table.ts'

export type Axis = 'row' | 'col'
export const MAX_LEVEL = 7
/** Ebenen je Zeile und Spalte (1 bis 7, ohne Eintrag: keine Gruppe); above/left: die Zusammenfassung steht oberhalb bzw. links der Gruppe */
export interface Outline { row?: Record<string, number>; col?: Record<string, number>; above?: true; left?: true }
type Attrs = Record<string, string>
/** r1, c1, r2, c2 */
export type Area = [number, number, number, number]
/** area: Druckbereiche; rows/cols: Zeilen und Spalten, die auf jeder Seite wiederkehren; rowBreaks/colBreaks: Umbruch vor dieser Zeile bzw. Spalte;
 * page, margins, opts, hf: Angaben der Seiteneinrichtung, Ränder, Druckoptionen und Kopf-/Fußzeilen in der Schreibweise der Datei; fit: Anpassen an die Seite */
export interface Print { area?: Area[]; rows?: [number, number]; cols?: [number, number]; rowBreaks?: number[]; colBreaks?: number[]; page?: Attrs; margins?: Attrs; opts?: Attrs; hf?: Attrs; fit?: true }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const whole = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi

// ---------------- Lesen ----------------

const levels = (x: unknown, max: number): Record<string, number> | undefined => {
  if (!isObj(x)) return undefined
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(x)) if (/^\d{1,6}$/.test(k) && Number(k) < max && whole(v, 1, MAX_LEVEL)) out[k] = v
  return Object.keys(out).length ? out : undefined
}
export function readOutline(x: unknown): Outline | undefined {
  if (!isObj(x)) return undefined
  const row = levels(x.row, MAX_ROWS), col = levels(x.col, MAX_COLS), out: Outline = { ...(row ? { row } : {}), ...(col ? { col } : {}) }
  if (!row && !col) return undefined
  if (x.above === true) out.above = true
  if (x.left === true) out.left = true
  return out
}

/** Excel schreibt Ränder mit bis zu 17 Nachkommastellen */
const NUM = /^\d{1,3}(\.\d{1,20})?$/, FLAG = /^(?:0|1|true|false)$/, WORD = /^[A-Za-z0-9]{1,24}$/
/** Erlaubte Angaben je Gruppe und ihre Form */
const PAGE: Record<string, RegExp> = { paperSize: /^\d{1,3}$/, scale: /^\d{1,3}$/, firstPageNumber: /^-?\d{1,5}$/, fitToWidth: /^\d{1,3}$/, fitToHeight: /^\d{1,3}$/, pageOrder: WORD, orientation: WORD, usePrinterDefaults: FLAG, blackAndWhite: FLAG, draft: FLAG, cellComments: WORD, useFirstPageNumber: FLAG, errors: WORD, horizontalDpi: /^\d{1,5}$/, verticalDpi: /^\d{1,5}$/, copies: /^\d{1,3}$/ }
const MARGINS: Record<string, RegExp> = { left: NUM, right: NUM, top: NUM, bottom: NUM, header: NUM, footer: NUM }
const OPTS: Record<string, RegExp> = { horizontalCentered: FLAG, verticalCentered: FLAG, headings: FLAG, gridLines: FLAG, gridLinesSet: FLAG }
const TEXT = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f]{0,2000}$/
const HF: Record<string, RegExp> = { differentOddEven: FLAG, differentFirst: FLAG, scaleWithDoc: FLAG, alignWithMargins: FLAG, oddHeader: TEXT, oddFooter: TEXT, evenHeader: TEXT, evenFooter: TEXT, firstHeader: TEXT, firstFooter: TEXT }
const attrs = (x: unknown, ok: Record<string, RegExp>): Attrs | undefined => {
  if (!isObj(x)) return undefined
  const out: Attrs = {}
  for (const [k, v] of Object.entries(x)) if (Object.hasOwn(ok, k) && typeof v === 'string' && ok[k].test(v)) out[k] = v
  return Object.keys(out).length ? out : undefined
}
const MAX_BREAKS = 1000
const byNumber = (a: number, b: number) => a - b
const breaks = (x: unknown, max: number): number[] | undefined => {
  if (!Array.isArray(x)) return undefined
  const l = [...new Set(x.filter((v): v is number => whole(v, 1, max - 1)))].sort((a, b) => a - b).slice(0, MAX_BREAKS)
  return l.length ? l : undefined
}
const pair = (x: unknown, max: number): [number, number] | undefined => Array.isArray(x) && x.length === 2 && whole(x[0], 0, max - 1) && whole(x[1], x[0], max - 1) ? [x[0], x[1]] : undefined
const readArea = (x: unknown): Area[] | undefined => {
  if (!Array.isArray(x)) return undefined
  const l = x.filter((a): a is Area => Array.isArray(a) && a.length === 4 && whole(a[0], 0, MAX_ROWS - 1) && whole(a[1], 0, MAX_COLS - 1) && whole(a[2], a[0], MAX_ROWS - 1) && whole(a[3], a[1], MAX_COLS - 1)).slice(0, 100).map((a): Area => [a[0], a[1], a[2], a[3]])
  return l.length ? l : undefined
}
export function readPrint(x: unknown): Print | undefined {
  if (!isObj(x)) return undefined
  const out: Print = {}, area = readArea(x.area)
  if (area) out.area = area
  const rows = pair(x.rows, MAX_ROWS), cols = pair(x.cols, MAX_COLS), rb = breaks(x.rowBreaks, MAX_ROWS), cb = breaks(x.colBreaks, MAX_COLS), page = attrs(x.page, PAGE), margins = attrs(x.margins, MARGINS), opts = attrs(x.opts, OPTS), hf = attrs(x.hf, HF)
  if (rows) out.rows = rows
  if (cols) out.cols = cols
  if (rb) out.rowBreaks = rb
  if (cb) out.colBreaks = cb
  if (page) out.page = page
  if (margins) out.margins = margins
  if (opts) out.opts = opts
  if (hf) out.hf = hf
  if (x.fit === true) out.fit = true
  return Object.keys(out).length ? out : undefined
}

// ---------------- Ändern ----------------

/** Schritt, der Angaben der Druckeinrichtung setzt oder entfernt (null), je Angabe („page.orientation“, „opts.gridLines“, „fit“, „area“, „rows“, „cols“) und je Umbruch („rowBreaks.12“): Ändern zwei Verschiedenes, gilt beides */
export type PrintStep = Extract<Op, { t: 'print' }>
export type PrintPart = string | Area[] | [number, number]
export type PrintChange = Record<string, PrintPart | null>
const MARKS = { area: readArea, rows: (x: unknown) => pair(x, MAX_ROWS), cols: (x: unknown) => pair(x, MAX_COLS) }
const isMark = (k: string): k is keyof typeof MARKS => Object.hasOwn(MARKS, k)
/** Umbruch vor dieser Zeile oder Spalte; null: eine andere Angabe */
const breakOf = (k: string): ['rowBreaks' | 'colBreaks', number] | null => {
  const m = /^(row|col)Breaks\.([1-9]\d{0,5})$/.exec(k), i = Number(m?.[2])
  return m && i < (m[1] === 'row' ? MAX_ROWS : MAX_COLS) ? [`${m[1] as Axis}Breaks`, i] : null
}
/** Genug, um alle Umbrüche eines Blatts und alle anderen Angaben zu ändern */
const MAX_PARTS = 2 * MAX_BREAKS + 100
const GROUPS = { page: PAGE, margins: MARGINS, opts: OPTS, hf: HF }
const place = (k: string) => k.split('.') as [keyof typeof GROUPS, string]
export function readPrintChange(x: unknown): PrintChange | null {
  if (!isObj(x)) return null
  const out: PrintChange = {}
  for (const [k, v] of Object.entries(x).slice(0, MAX_PARTS)) {
    if (isMark(k)) { const y = v === null ? null : MARKS[k](v); if (y !== undefined) out[k] = y; continue }
    const [g, n] = place(k), ok = k === 'fit' || breakOf(k) ? /^1$/ : Object.hasOwn(GROUPS, g) && n !== undefined && Object.hasOwn(GROUPS[g], n) ? GROUPS[g][n] : null
    if (ok && (v === null || typeof v === 'string' && ok.test(v))) out[k] = v
  }
  return Object.keys(out).length ? out : null
}
export function applyPrint(p: Print | undefined, c: PrintChange): Print | undefined {
  const out: Print = { ...p }
  for (const [k, v] of Object.entries(c)) {
    if (isMark(k)) { if (v) Object.assign(out, { [k]: v }); else delete out[k]; continue }
    const br = breakOf(k)
    if (br) {
      // Ist das Blatt voll, bleiben die vorhandenen Umbrüche
      const [bk, i] = br, rest = (out[bk] ?? []).filter(x => x !== i), l = v && rest.length < MAX_BREAKS ? [...rest, i].sort(byNumber) : rest
      if (l.length) out[bk] = l; else delete out[bk]
      continue
    }
    if (k === 'fit') { if (v) out.fit = true; else delete out.fit; continue }
    const [g, n] = place(k), { [n]: _, ...rest } = out[g] ?? {}, next = v === null ? rest : { ...rest, [n]: v as string }
    if (Object.keys(next).length) out[g] = next; else delete out[g]
  }
  return Object.keys(out).length ? out : undefined
}
/** Dieselben Angaben, wie sie jetzt sind: Damit nimmt Rückgängig den Schritt zurück */
export const printNow = (p: Print | undefined, c: PrintChange): PrintChange =>
  Object.fromEntries(Object.keys(c).map((k): [string, PrintPart | null] => { if (isMark(k)) return [k, p?.[k] ?? null]; const b = breakOf(k); if (b) return [k, p?.[b[0]]?.includes(b[1]) ? '1' : null]; const [g, n] = place(k); return [k, k === 'fit' ? p?.fit ? '1' : null : p?.[g]?.[n] ?? null] }))
/** Druckbereich, Titel und Umbrüche, die in now anders sind als in was: zurück auf was */
export function marksBack(was: Print | undefined, now: Print | undefined): PrintChange | null {
  const c: PrintChange = {}
  for (const k of ['area', 'rows', 'cols'] as const) if (JSON.stringify(was?.[k]) !== JSON.stringify(now?.[k])) c[k] = was?.[k] ?? null
  for (const k of ['rowBreaks', 'colBreaks'] as const) { const a = new Set(was?.[k]), b = new Set(now?.[k]); for (const i of new Set([...a, ...b])) if (a.has(i) !== b.has(i)) c[`${k}.${i}`] = a.has(i) ? '1' : null }
  return Object.keys(c).length ? c : null
}

// ---------------- Verschieben ----------------

export function shiftOutline(o: Outline | undefined, axis: Axis, at: number, n: number): Outline | undefined {
  const l = o?.[axis]
  if (!o || !l) return o
  const next: Record<string, number> = {}
  for (const [k, v] of Object.entries(l)) { const to = shiftIndex(Number(k), at, n); if (to != null && to < (axis === 'row' ? MAX_ROWS : MAX_COLS)) next[to] = v }
  const { [axis]: _, ...rest } = o
  const out: Outline = Object.keys(next).length ? { ...rest, [axis]: next } : rest
  return out.row || out.col ? out : undefined
}
/** Wie shiftSpan, aber ganze Zeilen und Spalten bleiben ganz, und am Ende des Blatts wird gekürzt */
const shiftWhole = (a: number, b: number, at: number, n: number, max: number): [number, number] | null => {
  if (a === 0 && b === max - 1) return [a, b]
  const s = shiftSpan(a, b, at, n)
  // Was bis zum Blattende reicht, reicht auch nach dem Löschen bis dorthin
  return s && s[0] < max ? [s[0], b === max - 1 ? b : Math.min(s[1], max - 1)] : null
}
/** Bereich um n versetzt: Ganze Zeilen und Spalten bleiben ganz, sonst endet er am Blattrand; null: er läge außerhalb */
const moveSpan = (a: number, b: number, n: number, max: number): [number, number] | null => a === 0 && b === max - 1 ? [a, b] : a + n < 0 || a + n >= max ? null : [a + n, Math.min(b + n, max - 1)]
/** Was sich nicht sauber anpassen lässt, fällt weg: ein Druckbereich, der ganz gelöscht wird, ein Umbruch vor einer gelöschten Zeile */
export function shiftPrint(p: Print | undefined, axis: Axis, at: number, n: number): Print | undefined {
  if (!p) return p
  const row = axis === 'row', max = row ? MAX_ROWS : MAX_COLS, out: Print = { ...p }
  const [a, b] = row ? [0, 2] : [1, 3]
  if (p.area) {
    const l = p.area.flatMap((x): Area[] => { const s = shiftWhole(x[a], x[b], at, n, max); if (!s) return []; const y: Area = [...x]; y[a] = s[0]; y[b] = s[1]; return [y] })
    if (l.length) out.area = l; else delete out.area
  }
  const k = row ? 'rows' : 'cols'
  if (p[k]) { const s = shiftWhole(p[k]![0], p[k]![1], at, n, max); if (s) out[k] = s; else delete out[k] }
  const bk = row ? 'rowBreaks' : 'colBreaks'
  if (p[bk]) {
    const l = [...new Set(p[bk]!.flatMap(v => { const s = shiftIndex(v, at, n); return s != null && s > 0 && s < max ? [s] : [] }))].sort((x, y) => x - y)
    if (l.length) out[bk] = l; else delete out[bk]
  }
  return Object.keys(out).length ? out : undefined
}

/** Dasselbe für einen Schritt, den jemand gleichzeitig gemacht hat. Ein ganz gelöschter Bereich entfällt bei allen; null: nichts übrig */
export function shiftPrintStep(op: PrintStep, axis: Axis, at: number, n: number): PrintStep | null {
  const c: PrintChange = {}
  for (const [k, v] of Object.entries(op.c)) {
    const b = breakOf(k)
    if (b && b[0] === `${axis}Breaks`) { const to = shiftIndex(b[1], at, n); if (to && breakOf(`${b[0]}.${to}`)) c[`${b[0]}.${to}`] = v }
    else c[k] = isMark(k) && v ? shiftPrint({ [k]: v }, axis, at, n)?.[k] ?? null : v
  }
  return Object.keys(c).length ? { ...op, c } : null
}


// ---------------- Druckbereich, Titel und Umbrüche aus der Auswahl ----------------

export interface Marked { r1: number; c1: number; r2: number; c2: number }
/** Ganze Zeilen, ganze Spalten, das ganze Blatt oder ein Bereich */
type Whole = Axis | 'all' | undefined
const stepOf = (s: Sheet, c: PrintChange): PrintStep | null => {
  const now = printNow(s.print, c), left = Object.entries(c).filter(([k, v]) => JSON.stringify(now[k]) !== JSON.stringify(v))
  return left.length ? { t: 'print', s: s.id, c: Object.fromEntries(left) } : null
}
/** Druckbereich setzen; null: aufheben, dann wird gedruckt, was im Blatt steht. Ergebnis null: nichts zu tun */
export const areaStep = (s: Sheet, b: Marked | null): PrintStep | null => stepOf(s, { area: b && [[b.r1, b.c1, b.r2, b.c2]] })
/** Zeilen (row) oder Spalten (col) der Auswahl auf jeder Seite wiederholen; null: nicht mehr */
export const titleStep = (s: Sheet, axis: Axis, b: Marked | null): PrintStep | null => stepOf(s, axis === 'row' ? { rows: b && [b.r1, b.r2] } : { cols: b && [b.c1, b.c2] })
/** Umbruch über und links neben der markierten Zelle einfügen oder entfernen, bei ganzen Zeilen oder Spalten nur in dieser Richtung */
export const breakStep = (s: Sheet, b: Marked, whole: Whole, on: boolean): PrintStep | null => stepOf(s, {
  ...(b.r1 > 0 && whole !== 'col' && whole !== 'all' ? { [`rowBreaks.${b.r1}`]: on ? '1' : null } : {}),
  ...(b.c1 > 0 && whole !== 'row' && whole !== 'all' ? { [`colBreaks.${b.c1}`]: on ? '1' : null } : {}),
})
export const noBreaks = (s: Sheet): PrintStep | null => stepOf(s, Object.fromEntries([...(s.print?.rowBreaks ?? []).map(i => [`rowBreaks.${i}`, null]), ...(s.print?.colBreaks ?? []).map(i => [`colBreaks.${i}`, null])]))
/** Ausgeschnittenes zieht auf demselben Blatt um: Druckbereiche, die ganz darin liegen, und Titel aus ganzen Zeilen oder Spalten gehen mit */
export function movePrint(s: Sheet, b: Marked, whole: Axis | undefined, rows: number, cols: number): PrintStep | null {
  const p = s.print, inR = (a: number, z: number) => whole === 'col' || a >= b.r1 && z <= b.r2, inC = (a: number, z: number) => whole === 'row' || a >= b.c1 && z <= b.c2, c: PrintChange = {}
  if (p?.area?.some(a => inR(a[0], a[2]) && inC(a[1], a[3]))) {
    const l = p.area.flatMap((a): Area[] => { if (!inR(a[0], a[2]) || !inC(a[1], a[3])) return [a]; const r = moveSpan(a[0], a[2], rows, MAX_ROWS), k = moveSpan(a[1], a[3], cols, MAX_COLS); return r && k ? [[r[0], k[0], r[1], k[1]]] : [] })
    c.area = l.length ? l : null
  }
  if (p?.rows && whole === 'row' && inR(...p.rows)) c.rows = moveSpan(...p.rows, rows, MAX_ROWS)
  if (p?.cols && whole === 'col' && inC(...p.cols)) c.cols = moveSpan(...p.cols, cols, MAX_COLS)
  return stepOf(s, c)
}

// ---------------- Gruppieren ----------------

export type GroupOp = Extract<Op, { t: 'group' }>
export function applyGroup(o: Outline | undefined, op: GroupOp): Outline | undefined {
  const l = { ...o?.[op.axis] }
  for (const [k, v] of Object.entries(op.c)) if (v == null) delete l[k]; else l[k] = v
  const { [op.axis]: _, ...rest } = o ?? {}
  const out: Outline = Object.keys(l).length ? { ...rest, [op.axis]: l } : rest
  return out.row || out.col ? out : undefined
}
/** Schritt, der Zeilen oder Spalten von at bis to um eine Ebene tiefer (up) oder wieder heraus nimmt; null: nichts zu tun */
export function groupOp(s: Sheet, axis: Axis, at: number, to: number, up: boolean): GroupOp | null {
  const lv = s.outline?.[axis] ?? {}, c: Record<string, number | null> = {}, max = axis === 'row' ? MAX_ROWS : MAX_COLS
  if (up) for (let i = at; i <= Math.min(to, max - 1); i++) { const cur = lv[i] ?? 0; if (cur < MAX_LEVEL) c[i] = cur + 1 }
  else for (const k of Object.keys(lv)) { const i = Number(k); if (i >= at && i <= to) c[i] = lv[k] > 1 ? lv[k] - 1 : null }
  return Object.keys(c).length ? { t: 'group', s: s.id, axis, c } : null
}
/** Nach dem Aufheben: Zeilen und Spalten, die keiner Gruppe mehr angehören, sind wieder sichtbar */
export const afterUngroup = (s: Sheet, op: GroupOp): Op[] => {
  const gone = Object.entries(op.c).filter(([, v]) => v == null).map(([k]) => Number(k)).sort((a, b) => a - b), off = hiddenSet(s.hidden?.[op.axis]), out: Op[] = []
  for (const i of gone) if (off.has(i)) out.push(...hideOps(s, op.axis, i, i, false))
  return out
}

/** Eine Gruppe: Ebene, von bis, Zeile oder Spalte mit dem Knopf (sum, −1: keine) und ob sie zugeklappt ist (alles darin ausgeblendet) */
export interface Group { l: number; a: number; b: number; sum: number; closed: boolean }
export function groupsOf(s: Pick<Sheet, 'outline' | 'hidden'>, axis: Axis): Group[] {
  const lv = s.outline?.[axis]
  if (!lv) return []
  const idx = Object.keys(lv).map(Number).sort((x, y) => x - y), spans = s.hidden?.[axis] ?? [], above = axis === 'row' ? !!s.outline!.above : !!s.outline!.left, out: Group[] = []
  const closed = (a: number, b: number) => spans.some(([x, z]) => x <= a && z >= b)
  for (let l = 1; l <= MAX_LEVEL; l++) {
    let a = -1, b = -1
    const push = () => { if (a >= 0) out.push({ l, a, b, sum: above ? a - 1 : b + 1, closed: closed(a, b) }); a = -1 }
    for (const i of idx) { if (lv[i] < l) { push(); continue } if (a >= 0 && i === b + 1) b = i; else { push(); a = i; b = i } }
    push()
  }
  return out.sort((x, y) => x.a - y.a || x.l - y.l)
}
/** Größte Ebene einer Achse */
export const outlineDepth = (s: Pick<Sheet, 'outline'>, axis: Axis): number => Math.max(0, ...Object.values(s.outline?.[axis] ?? {}))
/** Gruppe auf- oder zuklappen */
export const toggleOps = (s: Sheet, axis: Axis, g: Group): Op[] => hideOps(s, axis, g.a, g.b, !g.closed)
/** Nur die Ebenen bis k zeigen: tiefere Zeilen und Spalten sind ausgeblendet */
export function levelOps(s: Sheet, axis: Axis, k: number): Op[] {
  const lv = s.outline?.[axis] ?? {}, out: Op[] = []
  const runs = (deeper: boolean): Span[] => {
    const l: Span[] = []
    for (const i of Object.keys(lv).map(Number).sort((x, y) => x - y)) { if ((lv[i] > k) !== deeper) continue; const z = l[l.length - 1]; if (z && z[1] === i - 1) z[1] = i; else l.push([i, i]) }
    return l
  }
  for (const [a, b] of runs(true)) out.push(...hideOps(s, axis, a, b, true))
  for (const [a, b] of runs(false)) out.push(...hideOps(s, axis, a, b, false))
  return out
}
// [/feature:xlsxprint]
