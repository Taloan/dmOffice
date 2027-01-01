// [feature:xlsxkeep]
// Angaben eines Blatts und einer Mappe aus Excel, die dmOffice nicht zeigt, aber beim Speichern im Originalformat unverändert wieder mitgibt:
// Standardbreite, Zoom, Registerfarbe, Formate ganzer Spalten … Sie wandern beim Einfügen und Löschen von Zeilen und Spalten mit.
// Geprüft wird hier, weil eine .dmtable auch von anderen stammen kann; lesen und schreiben: xlsx/ownKeep.ts.
import { keyOf, parseKey, refSpans, renameInFormula, shiftFormula } from './formula.ts'
import { decode, esc, wellFormed } from './xlsx/xml.ts'
import { shiftIndex, shiftSpan } from './layout.ts'
import { MAX_COLS, MAX_ROWS, readStyle, type Style } from './table.ts'

export type Attrs = Record<string, string>
type Axis = 'row' | 'col'
/** r1, c1, r2, c2 */
type Area = [number, number, number, number]
/** Letzte Spalte von Excel (ab 0) */
export const LAST_COL = 16383
/** v Ansicht (Zoom, Gitternetz …); split Teilung ohne Fixierung; tab Farbe des Registers; f Standardmaße (leer: Die Datei nennt keine);
 * w Breiten hinter den Daten [von, bis, Breite in Zeichen]; cs, rs Formate ganzer Spalten und Zeilen [von, bis, Format]; pl Zellen darin, die ausdrücklich keins haben;
 * xw, xh genaue Breite und Höhe, wo der Editor sie nicht so klein oder groß zeigen kann; ig übergangene Fehlerprüfungen; tip QuickInfo eines Links, solange sein Ziel u dasselbe ist */
export interface Own { v?: Attrs; split?: Attrs; tab?: string; f?: Attrs; w?: [number, number, number][]; cs?: [number, number, Style][]; rs?: [number, number, Style][]; pl?: string[]; xw?: Record<string, number>; xh?: Record<string, number>; ig?: { a: Area[]; k: Attrs }[]; tip?: Record<string, { u: string; t: string }> }


const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const whole = (x: unknown, lo: number, hi: number): x is number => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi
const NUM = /^\d{1,6}(\.\d{1,20})?$/, INT = /^\d{1,9}$/, FLAG = /^(?:0|1|true|false)$/, ZOOM = /^(?:0|[1-9]\d|[1-3]\d\d|400)$/, KEY = /^[A-Z]{1,3}[1-9]\d{0,6}$/
export const VIEW: Record<string, RegExp> = { showFormulas: FLAG, showGridLines: FLAG, showRowColHeaders: FLAG, showZeros: FLAG, rightToLeft: FLAG, showRuler: FLAG, showOutlineSymbols: FLAG, defaultGridColor: FLAG, showWhiteSpace: FLAG, view: /^(?:normal|pageBreakPreview|pageLayout)$/, colorId: /^\d{1,2}$/, zoomScale: ZOOM, zoomScaleNormal: ZOOM, zoomScaleSheetLayoutView: ZOOM, zoomScalePageLayoutView: ZOOM }
export const SPLIT: Record<string, RegExp> = { xSplit: NUM, ySplit: NUM, topLeftCell: KEY, activePane: /^(?:top|bottom)(?:Left|Right)$/ }
export const FORMAT: Record<string, RegExp> = { baseColWidth: INT, defaultColWidth: NUM, defaultRowHeight: NUM, customHeight: FLAG, thickTop: FLAG, thickBottom: FLAG }
export const IGNORE: Record<string, RegExp> = { evalError: FLAG, twoDigitTextYear: FLAG, numberStoredAsText: FLAG, formula: FLAG, formulaRange: FLAG, unlockedFormula: FLAG, emptyCellReference: FLAG, listDataValidation: FLAG, calculatedColumn: FLAG }
export const CALC: Record<string, RegExp> = { calcMode: /^(?:manual|auto|autoNoTable)$/, refMode: /^(?:A1|R1C1)$/, iterate: FLAG, iterateCount: /^(?:[1-9]\d{0,3}|[12]\d{4}|3[01]\d{3}|32[0-6]\d\d|327[0-5]\d|3276[0-7])$/, iterateDelta: /^\d{1,9}(\.\d{1,20})?(E-?\d{1,3})?$/i, fullPrecision: FLAG }
/** Nur bekannte Angaben mit gültigem Wert */
export const pickAttrs = (x: unknown, ok: Record<string, RegExp>): Attrs | undefined => {
  if (!isObj(x)) return undefined
  const l = Object.entries(x).filter((e): e is [string, string] => Object.hasOwn(ok, e[0]) && typeof e[1] === 'string' && ok[e[0]].test(e[1]))
  return l.length ? Object.fromEntries(l) : undefined
}
const MAX_LIST = 20_000
const spans = <T>(x: unknown, last: number, third: (v: unknown) => T | undefined): [number, number, T][] | undefined => {
  if (!Array.isArray(x)) return undefined
  const l = x.slice(0, MAX_LIST).flatMap((e): [number, number, T][] => { if (!Array.isArray(e) || !whole(e[0], 0, last) || !whole(e[1], e[0], last)) return []; const v = third(e[2]); return v === undefined ? [] : [[e[0], e[1], v]] })
  // Sortiert und ohne Überschneidung: Sonst wächst der Aufwand mit jeder doppelten Angabe
  let end = -1
  const out = l.sort((a, b) => a[0] - b[0]).filter(e => { if (e[0] <= end) return false; end = e[1]; return true })
  return out.length ? out : undefined
}
const width = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 409 ? v : undefined
const sizes = (x: unknown, max: number): Record<string, number> | undefined => {
  if (!isObj(x)) return undefined
  const l = Object.entries(x).filter((e): e is [string, number] => /^\d{1,6}$/.test(e[0]) && Number(e[0]) < max && width(e[1]) !== undefined)
  return l.length ? Object.fromEntries(l) : undefined
}
const readArea = (a: unknown): a is Area => Array.isArray(a) && a.length === 4 && whole(a[0], 0, 1048575) && whole(a[1], 0, LAST_COL) && whole(a[2], a[0], 1048575) && whole(a[3], a[1], LAST_COL)
export function readOwn(x: unknown): Own | undefined {
  if (!isObj(x)) return undefined
  const ig = Array.isArray(x.ig) ? x.ig.slice(0, 1000).flatMap(e => { const k = isObj(e) ? pickAttrs(e.k, IGNORE) : undefined, a = isObj(e) && Array.isArray(e.a) ? e.a.filter(readArea).slice(0, 1000) : []; return k && a.length ? [{ a, k }] : [] }) : []
  const tip = isObj(x.tip) ? Object.entries(x.tip).flatMap(([k, v]) => KEY.test(k) && isObj(v) && typeof v.u === 'string' && typeof v.t === 'string' && v.t.length <= 255 ? [[k, { u: v.u, t: v.t }] as const] : []) : []
  const pl = Array.isArray(x.pl) ? x.pl.filter((k): k is string => typeof k === 'string' && KEY.test(k)).slice(0, MAX_LIST) : []
  return tidy({ v: pickAttrs(x.v, VIEW), split: pickAttrs(x.split, SPLIT), tab: typeof x.tab === 'string' && /^#[0-9a-f]{6}$/i.test(x.tab) ? x.tab : undefined, f: isObj(x.f) ? pickAttrs(x.f, FORMAT) ?? (Object.keys(x.f).length ? undefined : {}) : undefined,
    w: spans(x.w, LAST_COL, width), cs: spans(x.cs, LAST_COL, v => readStyle(v)), rs: spans(x.rs, MAX_ROWS - 1, v => readStyle(v)), pl: pl.length ? pl : undefined, xw: sizes(x.xw, MAX_COLS), xh: sizes(x.xh, MAX_ROWS), ig: ig.length ? ig : undefined, tip: tip.length ? Object.fromEntries(tip) : undefined,
  })
}
const tidy = (o: Own): Own | undefined => { const l = Object.entries(o).filter(([, v]) => v !== undefined); return l.length ? Object.fromEntries(l) as Own : undefined }

/** Zeilen oder Spalten eingefügt (n > 0) oder gelöscht */
export function shiftOwn(o: Own | undefined, axis: Axis, at: number, n: number): Own | undefined {
  if (!o) return o
  const col = axis === 'col', last = col ? LAST_COL : MAX_ROWS - 1
  const move = <T>(l: [number, number, T][] | undefined) => { const r = l?.flatMap(([a, b, v]): [number, number, T][] => { const s = shiftSpan(a, b, at, n); return !s || s[0] > last ? [] : [[s[0], b === last && n < 0 ? last : Math.min(last, s[1]), v]] }); return r?.length ? r : undefined }
  const index = (r: Record<string, number> | undefined) => { const l = Object.entries(r ?? {}).flatMap(([k, v]) => { const i = shiftIndex(Number(k), at, n); return i == null || i > last ? [] : [[i, v]] }); return l.length ? Object.fromEntries(l) as Record<string, number> : undefined }
  const key = (k: string) => { const p = parseKey(k), i = shiftIndex(p[axis], at, n); return i == null || i > last ? null : keyOf(col ? p.row : i, col ? i : p.col) }
  const pl = o.pl?.flatMap(k => key(k) ?? []), tip = Object.entries(o.tip ?? {}).flatMap(([k, v]) => { const x = key(k); return x ? [[x, v] as const] : [] }), [p, q] = col ? [1, 3] : [0, 2]
  const ig = o.ig?.flatMap(e => { const a = e.a.flatMap((x): Area[] => { const s = shiftSpan(x[p], x[q], at, n); const end = col ? LAST_COL : 1048575; if (!s || s[0] > end) return []; const y: Area = [...x]; y[p] = s[0]; y[q] = x[q] === end ? end : Math.min(end, s[1]); return [y] }); return a.length ? [{ ...e, a }] : [] })
  return tidy({ ...o, ...(col ? { w: move(o.w), cs: move(o.cs), xw: index(o.xw) } : { rs: move(o.rs), xh: index(o.xh) }), pl: pl?.length ? pl : undefined, tip: tip.length ? Object.fromEntries(tip) : undefined, ig: ig?.length ? ig : undefined })
}

// ---------------- Aussehen einer Zelle ----------------

/** Ein Farbverlauf oder Muster als kurzer Text: „p:darkGrid:FF0000:FFFFFF“, „l:90:0=FFFFFF,1=4472C4“ (Winkel), „r:0.5,0.5,0.5,0.5:0=…“ (links, rechts, oben, unten). „-“: Farbe von Excel gewählt */
const FILL = /^(?:p:[a-zA-Z0-9]{1,20}:(?:[0-9A-F]{6}|-):(?:[0-9A-F]{6}|-)|(?:l:-?\d{1,3}(?:\.\d{1,20})?|r:[01](?:\.\d{1,20})?(?:,[01](?:\.\d{1,20})?){3}):[01](?:\.\d{1,20})?=[0-9A-F]{6}(?:,[01](?:\.\d{1,20})?=[0-9A-F]{6}){1,19})$/
export const isFill = (v: unknown): v is string => typeof v === 'string' && v.length <= 800 && FILL.test(v)
/** Anteil der Vordergrundfarbe eines Musters */
const cover = (p: string) => p === 'gray0625' ? .0625 : p === 'gray125' ? .125 : p.startsWith('light') ? .25 : p === 'darkGray' ? .75 : .5
/** Mischfarbe, die der Editor zeigt. Steht sie nicht mehr an der Zelle, hat jemand die Füllung geändert, und das Muster gilt nicht mehr */
export function fillColor(f: string): string {
  const rgb = (h: string) => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), hex = (c: number[]) => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase(), p = f.split(':')
  if (p[0] === 'p') { const a = rgb(p[2] === '-' ? '000000' : p[2]), b = rgb(p[3] === '-' ? 'FFFFFF' : p[3]), t = cover(p[1]); return hex(a.map((v, i) => v * t + b[i] * (1 - t))) }
  const l = p[2].split(',').map(s => rgb(s.split('=')[1]))
  return hex([0, 1, 2].map(i => l.reduce((n, c) => n + c[i], 0) / l.length))
}
/** Seltenes je Zelle als Buchstaben: u nicht gesperrt, h Formel ausgeblendet, q Textpräfix, f ausfüllen, c über Auswahl zentriert, j und d senkrecht Blocksatz und verteilt, l und r Leserichtung, a Unterstreichung wie in der Buchhaltung, e Fehlerwert statt Text */
export const isRare = (v: unknown): v is string => typeof v === 'string' && /^[uhqfcjdlrae]{1,11}$/.test(v)

// ---------------- Mappe ----------------

/** Name, den dmOffice nicht rechnen kann: n Name, f Text in der Schreibweise der Datei, s Blatt (Id), auf dem er gilt, c Kommentar, h ausgeblendet */
export interface OddName { n: string; f: string; s?: string; c?: string; h?: true }
/** Eigenschaften der Datei: core und custom als XML, co Firma, mg Vorgesetzte Person */
export interface Doc { core?: string; custom?: string; co?: string; mg?: string }
/** Ohne XML-Kopf und Kommentare; so prüft und schreibt sie dmOffice */
export const isDocXml = (v: unknown): v is string => typeof v === 'string' && v.length <= 100_000 && wellFormed(v)
/** Namen, die Excel annimmt; von den eingebauten nur die des Spezialfilters (Druckbereich und Filter schreibt dmOffice selbst) */
export const isOddName = (v: unknown): v is string => typeof v === 'string' && v.length <= 255 && (/^_xlnm\.(?:Criteria|Extract|Database)$/i.test(v) || /^[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*$/u.test(v) && !/^_xl/i.test(v) && !/^(?:[A-Z]{1,3}\d{1,7}|R\d*C?\d*|C\d*)$/i.test(v))
const line = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const FONT = /^[^\p{C}<>&"]{1,31}$/u
export interface BookOwn { bf?: { ff: string; fs: number }; cp?: Attrs; doc?: Doc; nm?: OddName[] }
export function readBookOwn(x: unknown): BookOwn {
  if (!isObj(x)) return {}
  const b = isObj(x.bf) ? x.bf : {}, d = isObj(x.doc) ? x.doc : {}, cp = pickAttrs(x.cp, CALC), nm = Array.isArray(x.nm) ? x.nm.slice(0, 2000).flatMap((e): OddName[] => !isObj(e) || !isOddName(e.n) || !line(e.f, 8192) ? [] : [{ n: e.n, f: e.f, ...(line(e.s, 40) ? { s: e.s } : {}), ...(line(e.c, 255) ? { c: e.c } : {}), ...(e.h === true ? { h: true as const } : {}) }]) : []
  const doc: Doc = { ...(isDocXml(d.core) ? { core: d.core } : {}), ...(isDocXml(d.custom) ? { custom: d.custom } : {}), ...(line(d.co, 255) ? { co: d.co } : {}), ...(line(d.mg, 255) ? { mg: d.mg } : {}) }
  return { ...(typeof b.ff === 'string' && FONT.test(b.ff) && typeof b.fs === 'number' && b.fs >= 1 && b.fs <= 409 ? { bf: { ff: b.ff, fs: b.fs } } : {}), ...(cp ? { cp } : {}), ...(Object.keys(doc).length ? { doc } : {}), ...(nm.length ? { nm } : {}),
  }
}
/** Feste Bezüge folgen eingefügten und gelöschten Zeilen und Spalten; bewegliche ($A1 ohne $ vor der 1) meinen in Excel die Zelle, die den Namen benutzt, und bleiben */
export function shiftOdd(f: string, sheet: string, axis: Axis, at: number, n: number): string {
  let out = f
  try { for (const { from, to, ref } of refSpans(f, 'en').reverse()) { const fixed = [ref.a, ref.b ?? ref.a].every(e => axis === 'col' ? e.absCol : e.row != null && e.absRow); if (fixed) out = out.slice(0, from) + shiftFormula(f.slice(from, to), sheet, false, axis, at, n) + out.slice(to) } } catch { return f }
  return out
}
const each = <T extends BookOwn>(k: T | undefined, fn: (f: string) => string): T | undefined => k?.nm ? { ...k, nm: k.nm.map(x => { try { return { ...x, f: fn(x.f) } } catch { return x } }) } : k
export const shiftKeep = <T extends BookOwn>(k: T | undefined, sheet: string, axis: Axis, at: number, n: number): T | undefined => each(k, f => shiftOdd(f, sheet, axis, at, n))
/** Was mit gelöschten Zeilen oder Spalten verloren geht, für Rückgängig: own mit Stellen ab der ersten gelöschten, nm Namen [Name, Blatt, früherer Text] */
export interface Back { own?: Own; nm?: [string, string, string][] }
export function readBack(x: unknown): Back | undefined {
  if (!isObj(x)) return undefined
  const own = readOwn(x.own
  ), nm = Array.isArray(x.nm) ? x.nm.slice(0, 2000).filter((e): e is [string, string, string] => Array.isArray(e) && e.length === 3 && isOddName(e[0]) && typeof e[1] === 'string' && line(e[2], 8192)) : []
  return own || nm.length ? { ...(own ? { own } : {}), ...(nm.length ? { nm } : {}) } : undefined
}
const at_ = (axis: Axis, k: string, d: number) => { const p = parseKey(k); return axis === 'col' ? keyOf(p.row, p.col + d) : keyOf(p.row + d, p.col) }
/** Angaben des Bereichs at bis at + n - 1 */
function cutOwn(o: Own | undefined, axis: Axis, at: number, n: number): Own | undefined {
  if (!o) return undefined
  const col = axis === 'col', end = at + n - 1, [p, q] = col ? [1, 3] : [0, 2], hit = (k: string) => { const i = parseKey(k)[axis]; return i >= at && i <= end }
  const part = <T>(l: [number, number, T][] | undefined) => { const r = l?.filter(([a, b]) => a <= end && b >= at).map(([a, b, v]): [number, number, T] => [Math.max(a, at) - at, Math.min(b, end) - at, v]); return r?.length ? r : undefined }
  const index = (r: Record<string, number> | undefined) => { const l = Object.entries(r ?? {}).filter(([k]) => Number(k) >= at && Number(k) <= end).map(([k, v]) => [Number(k) - at, v]); return l.length ? Object.fromEntries(l) as Record<string, number> : undefined }
  const pl = o.pl?.filter(hit).map(k => at_(axis, k, -at)), tip = Object.entries(o.tip ?? {}).filter(([k]) => hit(k)).map(([k, v]) => [at_(axis, k, -at), v] as const)
  const ig = o.ig?.flatMap(e => { const a = e.a.filter(x => x[p] <= end && x[q] >= at).map((x): Area => { const y: Area = [...x]; y[p] = Math.max(x[p], at) - at; y[q] = Math.min(x[q], end) - at; return y }); return a.length ? [{ a, k: e.k }] : [] })
  return tidy({
    ...(col ? { w: part(o.w), cs: part(o.cs), xw: index(o.xw) } : { rs: part(o.rs), xh: index(o.xh) }), pl: pl?.length ? pl : undefined, tip: tip.length ? Object.fromEntries(tip) : undefined, ig: ig?.length ? ig : undefined,
  })
}
/** Gegenstück: legt die Angaben an derselben Stelle wieder an */
function pasteOwn(o: Own | undefined, b: Own, axis: Axis, at: number, n: number): Own | undefined {
  const col = axis === 'col', end = at + n - 1, [p, q] = col ? [1, 3] : [0, 2]
  const join = <T>(l: [number, number, T][] | undefined, add: [number, number, T][] | undefined): [number, number, T][] | undefined => {
    if (!add) return l
    const all = [...(l ?? []).flatMap(([a, z, v]): [number, number, T][] => [...(a < at ? [[a, Math.min(z, at - 1), v] as [number, number, T]] : []), ...(z > end ? [[Math.max(a, end + 1), z, v] as [number, number, T]] : [])]), ...add.map(([a, z, v]): [number, number, T] => [a + at, Math.min(z + at, end), v])].sort((x, y) => x[0] - y[0]), out: [number, number, T][] = []
    for (const e of all) { const last = out[out.length - 1]; if (last && last[1] === e[0] - 1 && JSON.stringify(last[2]) === JSON.stringify(e[2])) last[1] = e[1]; else out.push([...e]) }
    return out
  }
  const index = (r: Record<string, number> | undefined, add: Record<string, number> | undefined) => add ? { ...r, ...Object.fromEntries(Object.entries(add).map(([k, v]) => [Number(k) + at, v])) } : r
  const ig = (o?.ig ?? []).map(e => ({ ...e, a: [...e.a] }))
  for (const e of b.ig ?? []) for (const x of e.a) {
    const y: Area = [...x]; y[p] += at; y[q] = Math.min(y[q] + at, end)
    let own = ig.find(g => JSON.stringify(g.k) === JSON.stringify(e.k))
    if (!own) ig.push(own = { a: [], k: e.k })
    // Mitten im Bereich gelöscht: Das Einfügen hat ihn schon wieder wachsen lassen. Am Rand: anfügen
    if (own.a.some(g => g[0] <= y[0] && g[1] <= y[1] && g[2] >= y[2] && g[3] >= y[3])) continue
    const near = own.a.find(g => [0, 1, 2, 3].every(i => i === p || i === q || g[i] === y[i]) && (g[q] === y[p] - 1 || g[p] === y[q] + 1))
    if (near) { near[p] = Math.min(near[p], y[p]); near[q] = Math.max(near[q], y[q]) } else own.a.push(y)
  }
  const pl = b.pl ? [...new Set([...o?.pl ?? [], ...b.pl.map(k => at_(axis, k, at))])] : o?.pl, tip = b.tip ? { ...o?.tip, ...Object.fromEntries(Object.entries(b.tip).map(([k, v]) => [at_(axis, k, at), v])) } : o?.tip
  return tidy({
    ...o,
    ...(col ? { w: join(o?.w, b.w), cs: join(o?.cs, b.cs), xw: index(o?.xw, b.xw) } : { rs: join(o?.rs, b.rs), xh: index(o?.xh, b.xh) }), pl, tip, ig: ig.length ? ig : undefined,
  })
}
interface Book { keep?: BookOwn; sheets: { id: string; name: string; own?: Own }[] }
/** Zu einem Löschen: was ein Einfügen an derselben Stelle nicht von selbst zurückbringt */
export function backOf(t: Book, id: string, axis: Axis, at: number, n: number): Back | undefined {
  const s = t.sheets.find(x => x.id === id), own = cutOwn(s?.own, axis, at, n), nm = s ? (t.keep?.nm ?? []).filter(x => { try { return shiftOdd(shiftOdd(x.f, s.name, axis, at, -n), s.name, axis, at, n) !== x.f } catch { return false } }).map((x): [string, string, string] => [x.n, x.s ?? '', x.f]) : []
  return own || nm.length ? { ...(own ? { own } : {}), ...(nm.length ? { nm } : {}) } : undefined
}
/** Mitgenommenes einer Tabelle bei eingefügten (n > 0) und gelöschten Zeilen und Spalten */
export function shiftBook<T extends Book>(t: T, id: string, axis: Axis, at: number, n: number, back?: Back): T {
  const name = t.sheets.find(s => s.id === id)!.name
  let keep = shiftKeep(t.keep, name, axis, at, n)
  if (back?.nm && keep?.nm) keep = { ...keep, nm: keep.nm.map(x => { const b = back.nm!.find(e => e[0] === x.n && e[1] === (x.s ?? '')); return b && x.f.includes('#REF!') ? { ...x, f: b[2] } : x }) }
  return { ...t, ...(keep ? { keep } : {}), sheets: t.sheets.map(s => {
    if (s.id !== id || !s.own && !back?.own) return s
    const { own, ...rest } = s, o = shiftOwn(own, axis, at, n), all = back?.own && n > 0 ? pasteOwn(o, back.own, axis, at, n) : o
    return all ? { ...rest, own: all } : rest
  }) }
}

// ---------------- Diagramme der Datei ----------------

const F = /<((?:[\w.-]+:)?f)>([^<]*)<\/\1>/g
const inChart = (cx: string, fn: (f: string) => string) => cx.replace(F, (all, n: string, f: string) => { const x = decode(f); let y = x; try { y = fn(x) } catch { /* unlesbar: bleibt */ } return y === x ? all : `<${n}>${esc(y)}</${n}>` })
/** Bezüge im Diagrammtext folgen wie Formeln; ohne Blattname („!$A$1“) meinen sie das Blatt des Diagramms (own) */
export const shiftChartXml = (cx: string, name: string, own: boolean, axis: Axis, at: number, n: number): string => inChart(cx, f => { if (f[0] !== '!') return shiftFormula(f, name, false, axis, at, n); if (!own) return f; const x = shiftFormula(f.slice(1), name, true, axis, at, n); return x.includes('#REF!') ? '#REF!' : '!' + x })
export const renameChartXml = (cx: string, from: string, to: string): string => inChart(cx, f => f[0] === '!' ? f : renameInFormula(f, from, to))
/** Andere Blätter, auf die das Diagramm zeigt; null: Ein Bezug ist gelöscht */
export function chartSheets(cx: string): string[] | null {
  const out: string[] = []
  let gone = false
  inChart(cx, f => { if (f.includes('#REF!')) gone = true; else if (f[0] !== '!') for (const { ref } of refSpans(f, 'en')) if (ref.sheet !== null) out.push(ref.sheet); return f })
  return gone ? null : out
}
type Pics = Record<string, { cx?: string } | null> | undefined
export const mapCharts = <T extends Pics>(l: T, fn: (cx: string) => string): T => { if (!l || !Object.values(l).some(p => p?.cx)) return l; return Object.fromEntries(Object.entries(l).map(([k, p]) => { const x = p?.cx && fn(p.cx); return [k, x && x !== p!.cx ? { ...p, cx: x } : p] })) as T }
export const renameKeep = <T extends BookOwn>(k: T | undefined, from: string, to: string): T | undefined => each(k, f => renameInFormula(f, from, to))
// [/feature:xlsxkeep]
