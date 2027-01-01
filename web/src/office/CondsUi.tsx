// Bedingte Formatierung im Raster: Bedienfeld mit Liste und Vorschau, Symbole. Rechnung in conds.ts.
import { Button, Checkbox, Dropdown, Field, Input, Option, OptionGroup, Text, ToggleButton, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { Add20Regular, ArrowDown20Regular, ArrowLeft20Regular, ArrowUp20Regular, Checkmark20Regular, Delete20Regular, Dismiss20Regular, Edit20Regular, SelectObject20Regular, TextBold20Regular, TextItalic20Regular, TextStrikethrough20Regular, TextUnderline20Regular } from '@fluentui/react-icons'
import { useEffect, useMemo, useRef } from 'react'
import { lang, t } from '../i18n'
import { useIsMobile } from '../shell/mobile'
import { type Area, areaName, cornerOf, meets, parseAreas, shiftAreas } from './areas.ts'
import { type Compare, COMPARES } from './checks.ts'
import { opName, showArea } from './ChecksUi'
import { barName, scaleName, setName } from './condNames.ts'
import { BARS, scalePoints, SCALES, type Visual } from './condPresets.ts'
import { atCorner, type Cond, type CondLook, type CondRule, type CondStyle, condView, dropConds, evenPoints, firstNumber, ICONS, moveCond, newCondId, offCorner, ordered, type Period, PERIODS, type Point, setCond } from './conds.ts'
import { colName, fromLocal, keyOf, parse, quoteSheet, shiftFormula, toLocal } from './formula.ts'
import { type Box, boxOfSel, limit, type Pos, type Selection, usedOf } from './grid.ts'
import { hasHeader, regionAt } from './rows.ts'
import { isDay, MAX_COLS, MAX_ROWS, type Op, type Sheet, show, type Table, type Values } from './table.ts'
import type { GridControl, State } from './TableGrid'
import { parseText } from './textFormat.ts'
import { useTones } from './tones.ts'
import { FieldGroup } from '../shell/FieldGroup'

// ---------------- Arten ----------------

const KINDS = ['cell', 'text', 'textNot', 'textStart', 'textEnd', 'date', 'blank', 'filled', 'dup', 'uniq', 'top', 'low', 'above', 'below', 'error', 'noError', 'formula', 'scale', 'bar', 'icons'] as const
type Kind = typeof KINDS[number]
export const kindName = (k: Kind) => ({
  cell: t('Zellwert vergleichen'), text: t('Zelltext enthält'), textNot: t('Text enthält nicht'), textStart: t('Text beginnt mit'), textEnd: t('Text endet mit'), date: t('Datum im Zeitraum'), blank: t('Zelle ist leer'), filled: t('Zelle ist nicht leer'),
  dup: t('Doppelte Werte'), uniq: t('Einmalige Werte'), top: t('Größte Werte'), low: t('Kleinste Werte'), above: t('Über dem Durchschnitt'), below: t('Unter dem Durchschnitt'), error: t('Fehlerwerte'), noError: t('Keine Fehlerwerte'), formula: t('Eigene Formel'),
  scale: t('Farbskala'), bar: t('Datenbalken'), icons: t('Symbole'),
})[k]
const FORM: Record<Kind, Pick<CondRule, 'k' | 'not' | 'how'>> = {
  cell: { k: 'cell' }, text: { k: 'text' }, textNot: { k: 'text', not: true }, textStart: { k: 'text', how: 'start' }, textEnd: { k: 'text', how: 'end' }, date: { k: 'date' }, blank: { k: 'blank' }, filled: { k: 'blank', not: true }, error: { k: 'error' }, noError: { k: 'error', not: true },
  dup: { k: 'dup' }, uniq: { k: 'dup', not: true }, top: { k: 'top' }, low: { k: 'top', not: true }, above: { k: 'avg' }, below: { k: 'avg', not: true }, formula: { k: 'formula' }, scale: { k: 'scale' }, bar: { k: 'bar' }, icons: { k: 'icons' },
}
const kindOf = (x: CondRule): Kind => KINDS.find(k => FORM[k].k === x.k && FORM[k].not === x.not && FORM[k].how === x.how) ?? KINDS.find(k => FORM[k].k === x.k)!
const visual = (k: Kind) => k === 'scale' || k === 'bar' || k === 'icons'
export const periodName = (p: Period) => ({ yesterday: t('gestern'), today: t('heute'), tomorrow: t('morgen'), last7Days: t('letzte 7 Tage'), lastWeek: t('letzte Woche'), thisWeek: t('diese Woche'), nextWeek: t('nächste Woche'), lastMonth: t('letzter Monat'), thisMonth: t('dieser Monat'), nextMonth: t('nächster Monat') })[p]
const two = (o: Compare) => o === 'between' || o === 'outside'
const num = (n: number) => String(n).replace('.', lang === 'de' ? ',' : '.')
const pointName = (p: Point['t'], first: boolean) => p === 'auto' ? t('Automatisch') : p === 'min' ? t('Kleinster Wert') : p === 'max' ? t('Größter Wert') : p === 'num' ? t('table|Zahl') : p === 'pct' ? t('table|Prozent') : first ? t('Quantil') : t('Quantil')

/** Fertige Darstellungen */
const PRESETS: CondStyle[] = [{ bg: '#FFC7CE', c: '#9C0006' }, { bg: '#FFEB9C', c: '#7F4F00' }, { bg: '#C6EFCE', c: '#006100' }, { bg: '#DDEBF7', c: '#1F4E78' }, { bg: '#E4D7F2', c: '#4A2F73' }, { c: '#C00000', b: true }]

/** Wert oder Formel so, wie sie eingegeben werden */
const fieldText = (f: string | undefined, date: boolean) => {
  if (f === undefined) return ''
  if (/^-?\d+(\.\d+)?$/.test(f)) return date ? show(Number(f), { k: 'date' }, lang) : num(Number(f))
  const m = /^"((?:[^"]|"")*)"$/.exec(f)
  // Text, der beim Lesen zu einer Zahl oder Formel würde, behält seine Anführungszeichen
  return m && m[1] && parseText(m[1].replace(/""/g, '"'), lang) === null && !/^[="]/.test(m[1]) ? m[1].replace(/""/g, '"') : '=' + toLocal(f, lang)
}
const readFormula = (s: string): string | null => { try { const f = fromLocal(s.trim().replace(/^=/, ''), lang); parse(f); return f } catch { return null } }
const literal = (s: string) => `"${s.replace(/"/g, '""')}"`
const onText = (on: Area[]) => on.map(a => areaName(a, MAX_ROWS)).join(lang === 'de' ? '; ' : ', ')
/** „Zellwert größer als 100“ */
export function condName(t_: Table, values: Values, s: Sheet, y: Cond): string {
  const x = atCorner(y), k = kindOf(x), o = cornerOf(x.on), date = isDay(s.cells[keyOf(o.row, o.col)]?.s?.nf), f = (y: 'a' | 'b') => { const v = fieldText(x[y], date); return v[0] === '=' ? v.slice(1) : x.k === 'text' ? `„${v}“` : v }
  if (k === 'cell') { const op = x.op ?? 'between'; return two(op) ? t('Wert {op} {a} und {b}', { op: opName(op), a: f('a'), b: f('b') }) : t('Wert {op} {a}', { op: opName(op), a: f('a') }) }
  if (x.k === 'text') return kindName(k) + ' ' + f('a')
  if (k === 'date') return t('Datum: {period}', { period: periodName(x.when!) })
  if (x.k === 'top') return x.pct ? k === 'top' ? t('Größte {n} %', { n: x.top ?? 10 }) : t('Kleinste {n} %', { n: x.top ?? 10 }) : k === 'top' ? t('Größte {n} Werte', { n: x.top ?? 10 }) : t('Kleinste {n} Werte', { n: x.top ?? 10 })
  if (k === 'formula') return '=' + toLocal(x.a ?? '', lang)
  void t_; void values
  return kindName(k)
}

// ---------------- Zustand ----------------

type Target = 'on' | 'a' | 'b'
interface Draft {
  s: string; id: string | null; n: number; kind: Kind; op: Compare; a: string; b: string; when: Period; top: string; pct: boolean; keep: Partial<CondRule>
  pts: Point[]; set: string; rev: boolean; bare: boolean; c: string; neg: string; solid: boolean; st: CondStyle; stop: boolean; on: string; pick: Target | null; from: Pos | null; went?: boolean; /** Bezugszelle der Formeln, wenn sie nicht die Ecke o des Bereichs ist (offCorner) */ base?: { at: string; o: string }; /** Feld, in dem nach dem Öffnen aus dem Menü die Schreibmarke steht */ focus?: { k: 'kind' | 'value' }
}
/** Vorbelegung einer neuen Regel */
export type DraftStart = Partial<Pick<Draft, 'kind' | 'op' | 'when' | 'pct'>>
export interface CondEnv {
  st: { current: State }; set: (x: Partial<State>) => void; sheetNow: () => Sheet; apply: (ops: Op[], more?: Partial<State>) => void; write: boolean; table: Table; values: Values
  focusGrid: () => void; commit: () => boolean; touch: { current: boolean }; onNote: (text: string) => void; reveal: (p: Pos, to?: Pos) => void
}
const FRESH = { op: '>' as Compare, a: '', b: '', when: 'today' as Period, top: '10', pct: false, keep: {}, pts: [] as Point[], set: '3Arrows', rev: false, bare: false, c: BARS[0] as string, neg: '#FF0000', solid: false, st: PRESETS[0], stop: false, pick: null, from: null }

export function useConds(env: CondEnv) {
  const x = useRef(env); x.current = env
  const ui = useRef<{ list: string | null; draft: Draft | null; /** Vorschau aus dem Menü */ peek: { s: string; id: string; rule: Cond } | null }>({ list: null, draft: null, peek: null })
  const { st, sheetNow, table, values, write } = env
  const put = (y: Partial<typeof ui.current>) => { ui.current = { ...ui.current, ...y }; x.current.set({}) }
  const draft = ui.current.draft, change = (y: Partial<Draft>) => { if (ui.current.draft) put({ draft: { ...ui.current.draft, ...y } }) }
  const home = useRef<Selection | null>(null)
  const boxSel = (s: Selection): Box => ({ r1: Math.min(s.a.row, s.f.row), r2: s.whole === 'col' || s.whole === 'all' ? MAX_ROWS - 1 : Math.max(s.a.row, s.f.row), c1: Math.min(s.a.col, s.f.col), c2: s.whole === 'row' || s.whole === 'all' ? MAX_COLS - 1 : Math.max(s.a.col, s.f.col) })
  const isDate = (s: Sheet, on: Area[]) => { const o = cornerOf(on); return isDay(s.cells[keyOf(o.row, o.col)]?.s?.nf) }

  /** Bereich der Auswahl; die Überschrift einer ganzen Spalte bleibt ausgenommen */
  const target = () => {
    const sh = sheetNow(), sel = st.current.sel, b = boxSel(sel), v = x.current.values[sh.id] ?? new Map()
    if (sel.whole === 'col') { const first = limit(b, usedOf(sh), 'col'); let r = 0; while (r < first.r2 && (v.get(keyOf(r, b.c1)) ?? '') === '') r++; const around = regionAt(v, r, b.c1); if (around && hasHeader(sh, v, around)) b.r1 = around.r1 + 1 }
    const on: Area[] = [[b.r1, b.c1, b.r2, b.c2]]
    return { sh, on, first: v.get(keyOf(b.r1, b.c1)) }
  }
  /** Neue Regel für die Auswahl */
  const add = (y?: DraftStart) => {
    x.current.commit(); home.current = st.current.sel
    const { sh, on, first } = target(), date = isDate(sh, on)
    put({ list: sh.id, draft: { ...FRESH, s: sh.id, id: null, n: firstNumber(sh), kind: date ? 'date' : typeof first === 'string' ? 'text' : 'cell', ...y, on: onText(on), ...(y ? { focus: { k: y.kind ? 'value' as const : 'kind' as const } } : {}) } })
  }
  /** Regel aus einer Vorlage für die Auswahl; eine gleichartige mit genau demselben Bereich wird ersetzt, sie wäre ohnehin verdeckt */
  const placed = (r: Visual) => {
    const { sh, on } = target(), o = cornerOf(on), old = Object.entries(sh.conds ?? {}).find(([, c]) => c.k === r.k && JSON.stringify(c.on) === JSON.stringify(on))
    return { s: sh.id, id: old?.[0] ?? newCondId(), rule: { ...r, n: firstNumber(sh), on, at: keyOf(o.row, o.col) } as Cond }
  }
  /** Vorschau im Raster ohne Änderung der Datei; auf sehr großen Blättern entfällt sie */
  const peek = (r: Visual | null) => { if (r && (x.current.values[sheetNow().id]?.size ?? 0) > 150000) r = null; if (r || ui.current.peek) put({ peek: r && placed(r) }) }
  const place = (r: Visual) => { const p = placed(r); put({ draft: null, peek: null }); x.current.apply([setCond(p.s, p.id, p.rule)]) }
  /** Regeln aus der Auswahl schneiden oder alle Regeln des Blatts löschen */
  const clear = (all?: boolean) => {
    const sh = sheetNow(), b = boxOfSel(st.current.sel)
    put({ draft: null, peek: null }); x.current.apply(all ? Object.keys(sh.conds ?? {}).map(id => setCond(sh.id, id, null)) : dropConds(sh, [[b.r1, b.c1, b.r2, b.c2]]))
    if (!sheetNow().conds) put({ list: null })
  }
  const edit = (id: string) => {
    const sh = sheetNow(), rule = sh.conds?.[id], c = rule && atCorner(rule)
    if (!c) return
    home.current = st.current.sel
    const date = isDate(sh, c.on), { on, n, k: _k, op, a, b, when, top, pct, pts, set, rev, bare, c: color, neg, solid, s, stop, at: _at, not: _not, how: _how, ...keep } = c, kind = kindOf(c), off = offCorner(c), o = cornerOf(on)
    put({ list: sh.id, draft: { ...FRESH, s: sh.id, id, n, kind, op: op ?? FRESH.op, a: kind === 'formula' ? '=' + toLocal(a ?? '', lang) : fieldText(a, date), b: fieldText(b, date), when: when ?? 'today', top: String(top ?? 10), pct: !!pct, keep, pts: pts ?? [], set: set ?? FRESH.set, rev: !!rev, bare: !!bare, c: color ?? FRESH.c, neg: neg ?? color ?? FRESH.neg, solid: !!solid, st: s ?? {}, stop: !!stop, on: onText(on), ...(off ? { base: { at: off, o: keyOf(o.row, o.col) } } : {}) } })
  }
  const open = () => { const sh = sheetNow(); if (sh.conds) { x.current.commit(); put({ list: sh.id, draft: null }) } else add() }
  const back = (d: Draft | null) => { const sel = home.current; if (d && sel && st.current.table.sheets.some(y => y.id === d.s) && (d.s !== sheetNow().id || d.went)) { x.current.set({ sheet: d.s, sel, fill: null }); setTimeout(() => x.current.reveal(sel.f)) } setTimeout(() => x.current.focusGrid()) }
  /** Markieren einschalten und zeigen, wo der Bereich des Feldes liegt, auch auf einem anderen Blatt */
  const aim = (k: Target) => { const d = ui.current.draft; if (d) change({ pick: k, from: null, ...(showArea(x, d.s, k === 'on' ? null : d[k].trim()[0] === '=' ? d[k] : '', d.on, home.current) ? { went: true } : {}) }) }
  const shut = () => { const d = ui.current.draft; put({ list: null, draft: null }); back(d) }
  const toList = () => { const d = ui.current.draft, has = !!st.current.table.sheets.find(y => y.id === d?.s)?.conds; put({ draft: null, ...(has ? {} : { list: null }) }); back(d) }

  /** Angaben des Bedienfelds als Regel; Text: was noch fehlt */
  const read = (d: Draft, tb: Table): Cond | string => {
    const sh = tb.sheets.find(y => y.id === d.s), on = parseAreas(d.on, MAX_ROWS, MAX_COLS)
    if (!sh) return t('Das Blatt gibt es nicht mehr.')
    if (!on?.length) return t('Es fehlt ein Bereich, für den die Regel gilt.')
    const out: Cond = { ...d.keep, ...FORM[d.kind], n: d.n, on }, o = cornerOf(on), here = () => { const k = keyOf(o.row, o.col); out.at = d.base?.o === k ? d.base.at : k }
    const one = (s: string): string | null => { const y = s.trim(); if (!y) return null; if (y[0] === '=') return readFormula(y); const n = out.k === 'text' ? null : parseText(y, lang); return n === null ? literal(y) : String(n) }
    if (d.kind === 'formula') { const f = d.a.trim() && readFormula(d.a); if (!f) return t('Es fehlt eine gültige Formel.'); out.a = f; here() }
    if (out.k === 'cell') { const a = one(d.a), b = two(d.op) ? one(d.b) : undefined; if (a === null || b === null) return t('Es fehlt ein gültiger Vergleichswert.'); out.op = d.op; out.a = a; if (b !== undefined) out.b = b; here() }
    if (out.k === 'text') { const a = one(d.a); if (a === null) return t('Es fehlt der Text.'); out.a = a; here() }
    if (out.k === 'date') out.when = d.when
    if (out.k === 'top') { const n = Number(d.top); if (!Number.isInteger(n) || n < 1 || n > (d.pct ? 100 : 100000)) return t('Es fehlt eine Anzahl ab 1.'); out.top = n; if (d.pct) out.pct = true }
    if (visual(d.kind)) {
      out.pts = d.pts; here()
      if (d.pts.some(p => ['num', 'pct', 'pctl'].includes(p.t) && p.v === undefined)) return t('Es fehlt eine gültige Zahl.')
      if (out.k === 'icons') { out.set = d.set; if (d.rev) out.rev = true }
      if (out.k === 'bar') { out.c = d.c; out.neg = d.neg; if (d.solid) out.solid = true }
      if (d.bare && out.k !== 'scale') out.bare = true
    } else {
      if (!Object.keys(d.st).length && !d.stop) return t('Es fehlt eine Darstellung.')
      if (Object.keys(d.st).length) out.s = d.st
      if (d.stop) out.stop = true
    }
    return out
  }
  const save = () => {
    const d = ui.current.draft, c = d && read(d, st.current.table)
    if (!d || !c || typeof c === 'string') return
    put({ draft: null }); x.current.apply([setCond(d.s, d.id ?? newCondId(), c)]); back(d)
  }
  const remove = (id: string) => { const d = ui.current.draft; put({ draft: null }); x.current.apply([setCond(d?.s ?? sheetNow().id, id, null)]); if (!st.current.table.sheets.find(y => y.id === ui.current.list)?.conds) put({ list: null }); back(d) }
  const move = (id: string, by: -1 | 1) => x.current.apply(moveCond(sheetNow(), id, by))
  const point = (s: Selection): boolean => {
    const d = ui.current.draft
    if (!d?.pick) return false
    let b = boxSel(s), from = d.from
    if (x.current.touch.current && !s.whole) { if (from) { b = { r1: Math.min(from.row, s.f.row), r2: Math.max(from.row, s.f.row), c1: Math.min(from.col, s.f.col), c2: Math.max(from.col, s.f.col) }; from = null } else from = s.a }
    const sh = sheetNow()
    if (d.pick === 'on') { if (sh.id === d.s) change({ on: onText([[b.r1, b.c1, b.r2, b.c2]]), from }); return true }
    change({ [d.pick]: '=' + toLocal(`${sh.id === d.s ? '' : quoteSheet(sh.name) + '!'}$${colName(b.c1)}$${b.r1 + 1}`, lang), from: null })
    return true
  }
  /** Schritte anderer: Der offene Bereich bleibt bei seinen Zellen */
  const follow = (ops: Op[]) => {
    ui.current.peek = null
    for (const op of ops) {
      const d = ui.current.draft
      if (!d || op.t !== 'ins' && op.t !== 'del' || op.s !== d.s) continue
      const n = op.t === 'ins' ? op.n : -op.n, on = parseAreas(d.on, MAX_ROWS, MAX_COLS), own = sheetNow().name, fix = (v: string) => { if (v[0] !== '=') return v; try { return '=' + toLocal(shiftFormula(fromLocal(v.slice(1), lang), own, true, op.axis, op.at, n), lang) } catch { return v } }
      const shift = (l: Area[]) => shiftAreas(l, op.axis, op.at, n, op.axis === 'row' ? MAX_ROWS : MAX_COLS), next = on && shift(on), corner = (l: Area[]) => { const o = cornerOf(l); return keyOf(o.row, o.col) }
      const at = d.base && parseAreas(d.base.at, MAX_ROWS, MAX_COLS), to = at && shift(at), base = on && to?.length && next?.length && corner(on) === d.base!.o ? { at: corner(to), o: corner(next) } : undefined
      ui.current.draft = { ...d, a: fix(d.a), b: fix(d.b), base, ...(next ? { on: onText(next) } : {}) }
    }
  }
  // Was im Bedienfeld steht, zeigt sich sofort in der Tabelle
  const sheet = sheetNow(), shown = ui.current.peek, view = useMemo(() => {
    if (shown?.s === sheet.id) return condView(table, values, { ...sheet, conds: { ...sheet.conds, [shown.id]: shown.rule } })
    const c = draft && draft.s === sheet.id ? read(draft, table) : null, seen = c && typeof c !== 'string' ? { ...sheet, conds: { ...sheet.conds, [draft!.id ?? 'cpreview']: c } } : sheet
    return seen.conds ? condView(table, values, seen) : null
  }, [draft, shown, table, values, sheet]) // eslint-disable-line react-hooks/exhaustive-deps
  const ui_ = ui.current.draft ? 'edit' as const : ui.current.list === sheet.id && write ? 'list' as const : null
  return { ui: ui_, draft, change, aim, add, peek, place, clear, edit, open, shut, toList, read, save, remove, move, point, follow, view }
}

// ---------------- Symbole ----------------

/** Balken und Symbol einer Zelle; legt sie in fills (hinter den Text) und texts; liefert die Breite, die das Symbol vom Text beansprucht */
export function condMarks(cond: CondLook, p: { key: string; x: number; y: number; w: number; h: number; zoom: number; al?: string; va?: string }, cls: string, fills: React.ReactNode[], texts: React.ReactNode[]): number {
  const { bar, icon } = cond, { key, x, y, w, h } = p, mark = icon ? Math.round(Math.max(8, Math.min(14 * p.zoom, h - 6))) : 0
  if (bar && bar.to >= bar.from) {
    const room = w - 5, left = x + 2 + room * bar.from, wide = Math.max(1, room * (bar.to - bar.from)), back = bar.zero !== null && bar.to === bar.zero || bar.from > 0 && bar.zero === null
    fills.push(<div key={key + 'b'} data-bar={key} className={cls} style={{ left, top: y + 2, width: wide, height: h - 5, background: bar.solid ? bar.c : `linear-gradient(to ${back ? 'left' : 'right'}, ${bar.c}, color-mix(in srgb, ${bar.c} 25%, white))`, boxShadow: bar.solid ? undefined : `inset 0 0 0 1px ${bar.c}` }} />)
    if (bar.zero !== null) fills.push(<div key={key + 'z'} className={cls} style={{ left: x + 2 + room * bar.zero, top: y + 1, height: h - 3, width: 0, borderLeft: '1px dashed #1b1b1b' }} />)
  }
  if (icon) {
    const at = cond.bare && p.al === 'center' ? (w - mark) / 2 : cond.bare && p.al === 'right' ? w - mark - 4 : 3, top = p.va === 'top' ? 2 : p.va === 'middle' ? (h - 1 - mark) / 2 : h - mark - 4
    texts.push(<div key={key + 'i'} data-icon={`${icon.set} ${icon.i}`} className={cls} style={{ left: x + at, top: y + Math.max(1, top), width: mark, height: mark }}><Glyph set={icon.set} i={icon.i} /></div>)
  }
  return mark
}
/** Ein Symbol in einem Feld von 16 mal 16 */
export function Glyph({ set, i }: { set: string; i: number }) {
  const [shape, c, k] = ICONS[set][i], svg = (x: React.ReactNode) => <svg viewBox="0 0 16 16" style={{ display: 'block', width: '100%', height: '100%' }} aria-hidden>{x}</svg>, white = { stroke: '#fff', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' }
  const sign = (n: number, s: React.SVGProps<SVGPathElement>) => n === 0 ? <path d="M5 5l6 6M11 5l-6 6" {...s} /> : n === 1 ? <path d="M8 4v5M8 11.8v.1" {...s} /> : <path d="M4.5 8.3l2.4 2.4 4.6-5" {...s} />
  switch (shape) {
    case 'arrow': return svg(<path d="M8 1.5l5.5 6H10v7H6v-7H2.5z" fill={c} transform={`rotate(${k} 8 8)`} />)
    case 'disc': return svg(<circle cx="8" cy="8" r="6.5" fill={c} />)
    case 'light': return svg(<><rect x=".5" y=".5" width="15" height="15" rx="3" fill="#3B3B3B" /><circle cx="8" cy="8" r="5" fill={c} /></>)
    case 'sign': return svg(k === 0 ? <path d="M8 .8L15.2 8 8 15.2.8 8z" fill={c} /> : k === 1 ? <path d="M8 1.5L15.2 14.5H.8z" fill={c} /> : <circle cx="8" cy="8" r="6.8" fill={c} />)
    case 'mark': return svg(k >= 10 ? <><circle cx="8" cy="8" r="7.2" fill={c} />{sign(k - 10, white)}</> : sign(k, { ...white, stroke: c, strokeWidth: 2.6 }))
    case 'flag': return svg(<><path d="M3 1v14" stroke="#555" strokeWidth="1.6" /><path d="M4 1.8l9.5 3.7L4 9.2z" fill={c} /></>)
    case 'bars': return svg([0, 1, 2, 3].map(n => <rect key={n} x={1 + n * 3.7} y={11 - n * 3} width="2.8" height={4 + n * 3} fill={n < k ? c : '#C8C6C4'} />))
    case 'pie': return svg(<><circle cx="8" cy="8" r="6.5" fill={k === 4 ? c : '#fff'} stroke={c} strokeWidth="1.4" />{k > 0 && k < 4 && <path d={`M8 8V1.5A6.5 6.5 0 ${k > 2 ? 1 : 0} 1 ${[0, 14.5, 8, 1.5][k]} ${[0, 8, 14.5, 8][k]}z`} fill={c} />}</>)
    case 'star': { const d = 'M8 1.2l2.1 4.4 4.8.6-3.5 3.3.9 4.8L8 12l-4.3 2.3.9-4.8L1.1 6.2l4.8-.6z'; return svg(<><path d={d} fill="#fff" stroke={c} />{k === 2 ? <path d={d} fill={c} /> : k === 1 && <path d="M8 1.2V12l-4.3 2.3.9-4.8L1.1 6.2l4.8-.6z" fill={c} />}</>) }
    case 'tri': return svg(k < 0 ? <rect x="2" y="6.5" width="12" height="3" fill={c} /> : <path d="M8 3.5l6 9H2z" fill={c} transform={`rotate(${k} 8 8)`} />)
    case 'boxes': return svg([[1.5, 8.5], [8.5, 8.5], [1.5, 1.5], [8.5, 1.5]].map(([x, y], n) => <rect key={n} x={x} y={y} width="6" height="6" fill={n < k ? c : '#C8C6C4'} />))
  }
}

// ---------------- Bedienfeld ----------------

const useStyles = makeStyles({
  panel: { position: 'absolute', top: '34px', right: '22px', zIndex: 20, width: 'min(380px, calc(100% - 32px))', maxHeight: 'calc(100% - 56px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow28, '@media (max-width: 640px)': { top: '8px', right: '8px', width: 'calc(100% - 16px)', maxHeight: 'calc(100% - 16px)' } },
  head: { display: 'flex', alignItems: 'center', gap: '4px', padding: '8px 8px 4px 16px', fontWeight: 600, fontSize: '15px' }, headBack: { paddingLeft: '8px' },
  body: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px 16px 12px', overflowY: 'auto', minHeight: 0 },
  foot: { display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 16px 14px', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  list: { display: 'flex', flexDirection: 'column', padding: '0 8px 8px', overflowY: 'auto', minHeight: 0 },
  row: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 4px 6px 8px', borderRadius: tokens.borderRadiusMedium, ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } }, rowMine: { boxShadow: `inset 3px 0 0 ${tokens.colorBrandStroke1}` },
  name: { flex: 1, minWidth: 0, cursor: 'pointer', border: 'none', background: 'none', color: 'inherit', textAlign: 'left', padding: 0, font: 'inherit', fontSize: '13px', lineHeight: '18px' },
  area: { display: 'block', fontSize: '12px', color: tokens.colorNeutralForeground2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, cut: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  chip: { flexShrink: 0, boxSizing: 'border-box', width: '46px', height: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '1px', borderRadius: '3px', border: '1px solid #c8c6c4', backgroundColor: '#fff', color: '#1b1b1b', fontSize: '12px', overflow: 'hidden' },
  choices: { display: 'flex', flexWrap: 'wrap', gap: '6px' }, choice: { padding: 0, cursor: 'pointer', borderRadius: '5px', border: '2px solid transparent', background: 'none' }, chosen: { border: `2px solid ${tokens.colorBrandStroke1}` },
  pair: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '8px' },
  tools: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', fontSize: '13px' }, color: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' },
  well: { width: '34px', height: '24px', padding: '1px', border: '1px solid #8a8886', borderRadius: '4px', background: '#fff', cursor: 'pointer' },
  point: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1.3fr) minmax(0, 1fr)', gap: '6px', alignItems: 'center', marginBottom: '6px' },
  slim: { position: 'absolute', left: '8px', right: '8px', top: '8px', zIndex: 20, display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 8px 8px 14px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow28 },
  say: { fontSize: '12px', lineHeight: '17px', color: tokens.colorNeutralForeground2 },
})
const css = (s: CondStyle | undefined): React.CSSProperties => ({ ...(s?.bg ? { background: s.bg } : {}), ...(s?.c ? { color: s.c } : {}), fontWeight: s?.b ? 700 : 400, fontStyle: s?.i ? 'italic' : 'normal', textDecoration: `${s?.u ? 'underline' : ''} ${s?.st ? 'line-through' : ''}`.trim() || 'none' })
function Chip({ c }: { c: Pick<Cond, 'k' | 's' | 'pts' | 'set' | 'rev' | 'c' | 'solid'> }) {
  const s = useStyles()
  if (c.k === 'scale') return <span className={s.chip} style={{ background: `linear-gradient(to right, ${c.pts!.map(p => p.c).join(', ')})` }} />
  if (c.k === 'bar') return <span className={s.chip} style={{ background: `linear-gradient(to right, ${c.c}, ${c.solid ? c.c : `color-mix(in srgb, ${c.c} 25%, white)`} 65%, #fff 65%)` }} />
  if (c.k === 'icons') return <span className={s.chip}>{ICONS[c.set!].slice(-3).map((_, i, l) => { const n = ICONS[c.set!].length - l.length + i; return <span key={i} style={{ width: 13, height: 13 }}><Glyph set={c.set!} i={c.rev ? ICONS[c.set!].length - 1 - n : n} /></span> })}</span>
  return <span className={s.chip} style={css(c.s)}>Abc</span>
}

export function CondExtras({ g }: { g: GridControl }) { return g.checks.draft ? null : g.conds.ui === 'edit' ? <Editor g={g} /> : g.conds.ui === 'list' ? <List g={g} /> : null }

function List({ g }: { g: GridControl }) {
  const s = useStyles(), tone = useTones(), c = g.conds, list = ordered(g.sheet), b = g.box, from = (x: Cond) => { const off = offCorner(atCorner(x)); return off ? ' · ' + t('Formel für {cell}', { cell: off }) : '' }, mine = (x: Cond) => x.on.some(a => meets(a, [b.r1, b.c1, b.r2, b.c2]))
  return <div className={s.panel} role="region" aria-label={t('Bedingte Formatierung')} data-conds="list" onMouseDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); c.shut() } else if (!(e.ctrlKey || e.metaKey)) e.stopPropagation() }}>
    <div className={s.head}><span style={{ flex: 1 }}>{t('Bedingte Formatierung')}</span><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={c.shut} /></div>
    <div className={s.list}>
      {list.map(([id, x], i) => <div key={id} data-cond={id} className={mergeClasses(s.row, mine(x) && s.rowMine)}>
        <Chip c={x} />
        <button type="button" className={s.name} title={condName(g.table, g.values, g.sheet, x)} onClick={() => c.edit(id)}><span className={s.cut}>{condName(g.table, g.values, g.sheet, x)}</span><span className={s.area}>{onText(x.on.slice(0, 8))}{x.on.length > 8 ? ' …' : ''}{from(x)}</span></button>
        <span style={{ display: 'flex', flexShrink: 0 }}>
          <Button size="small" appearance="subtle" icon={<ArrowUp20Regular />} disabled={!i} aria-label={t('Früher anwenden')} title={t('Früher anwenden')} onClick={() => c.move(id, -1)} />
          <Button size="small" appearance="subtle" icon={<ArrowDown20Regular />} disabled={i === list.length - 1} aria-label={t('Später anwenden')} title={t('Später anwenden')} onClick={() => c.move(id, 1)} />
          <Button size="small" appearance="subtle" icon={<Edit20Regular />} aria-label={t('Regel bearbeiten')} title={t('Regel bearbeiten')} onClick={() => c.edit(id)} />
          <Button size="small" appearance="subtle" icon={<Delete20Regular style={{ color: tone.remove }} />} aria-label={t('Regel entfernen')} title={t('Regel entfernen')} onClick={() => c.remove(id)} />
        </span>
      </div>)}
    </div>
    <div className={s.foot}><Text size={200} style={{ flex: 1, color: tokens.colorNeutralForeground2 }}>{list.length > 1 ? t('Widersprechen sich Regeln, gilt die obere.') : ''}</Text><Button appearance="primary" icon={<Add20Regular />} onClick={() => c.add()}>{t('Neue Regel')}</Button></div>
  </div>
}

const GROUPS: [string, Kind[]][] = [['Werte', ['cell', 'text', 'textNot', 'textStart', 'textEnd', 'date', 'blank', 'filled', 'error', 'noError']], ['Im Vergleich mit den anderen Zellen', ['dup', 'uniq', 'top', 'low', 'above', 'below']], ['Grafisch', ['scale', 'bar', 'icons']], ['Frei', ['formula']]]
const groupName = (x: string) => x === 'Werte' ? t('table|Werte') : x === 'Grafisch' ? t('Nach der Größe des Werts') : x === 'Frei' ? t('Eigene Formel') : t('Im Vergleich mit den anderen Zellen')

function Editor({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), tone = useTones(), c = g.conds, d = c.draft!, now = c.read(d, g.table), off = typeof now === 'string' ? null : offCorner(now), calm = { onFocus: () => { if (d.pick) c.change({ pick: null }) } }
  const panel = useRef<HTMLDivElement>(null)
  // Das Menü gibt den Fokus beim Schließen erst an seinen Knopf zurück
  useEffect(() => { if (!d.focus || mobile) return; const k = d.focus.k, wait = window.setTimeout(() => panel.current?.querySelector<HTMLElement>(k === 'kind' ? '[role=combobox]' : ['cell', 'text', 'formula'].includes(FORM[d.kind].k) ? 'input' : '[data-apply]')?.focus(), 80); return () => window.clearTimeout(wait) }, [d.focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const range = (k: Target, label: string, hint?: string) => <Field label={label}><Input value={d[k]} placeholder={hint} onChange={(_, x) => c.change({ [k]: x.value, from: null })} onFocus={() => { if (!mobile && k === 'on') c.change({ pick: k, from: null }); else if (d.pick) c.change({ pick: null }) }} style={{ minWidth: 0, width: '100%', ...(d.pick === k ? { outline: `2px solid ${tokens.colorBrandStroke1}` } : {}) }}
    contentAfter={<Button size="small" appearance="transparent" icon={<SelectObject20Regular />} aria-label={t('In der Tabelle zeigen und markieren')} title={t('In der Tabelle zeigen und markieren')} onClick={() => c.aim(k)} />} /></Field>
  const kind = (k: Kind) => c.change({ kind: k, pick: null, ...(k === 'formula' && d.a[0] !== '=' ? { a: '' } : {}), ...(k === 'scale' ? { pts: scalePoints(SCALES[0]) } : k === 'bar' ? { pts: [{ t: 'auto' }, { t: 'auto' }] } : k === 'icons' ? { pts: evenPoints(d.set) } : {}) })
  const look = (y: Partial<CondStyle>) => c.change({ st: Object.fromEntries(Object.entries({ ...d.st, ...y }).filter(([, v]) => v !== undefined)) })
  const point = (i: number, y: Partial<Point>) => c.change({ pts: d.pts.map((p, j) => j === i ? { ...p, ...y } : p) })
  const well = (value: string | undefined, label: string, set: (v: string) => void) => <input type="color" className={s.well} aria-label={label} title={label} value={value ?? '#ffffff'} onChange={e => set(e.target.value.toUpperCase())} />
  const pointValue = (p: Point) => p.v === undefined ? '' : /^-?\d+(\.\d+)?$/.test(p.v) ? num(Number(p.v)) : '=' + toLocal(p.v, lang)
  const readPoint = (v: string): string | undefined => { const y = v.trim(); if (y[0] === '=') return readFormula(y) ?? undefined; const n = y ? parseText(y, lang) : null; return n === null ? undefined : String(n) }
  if (mobile && d.pick) return <div className={s.slim} data-conds="slim" onMouseDown={e => e.preventDefault()}>
    <div style={{ flex: 1, minWidth: 0 }}><div className={s.cut} style={{ fontWeight: 600 }}>{d[d.pick] || '…'}</div><div className={s.say}>{d.pick === 'on' ? t('Erste und letzte Zelle antippen') : t('Zelle antippen')}</div></div>
    <Button appearance="primary" icon={<Checkmark20Regular />} aria-label={t('Übernehmen')} onClick={() => c.change({ pick: null })} />
  </div>
  const types = (i: number): Point['t'][] => d.kind === 'bar' ? ['auto', i ? 'max' : 'min', 'num', 'pct', 'pctl'] : d.kind === 'icons' ? ['pct', 'num', 'pctl'] : i === 0 ? ['min', 'num', 'pct', 'pctl'] : i === d.pts.length - 1 ? ['max', 'num', 'pct', 'pctl'] : ['num', 'pct', 'pctl']
  const row = (i: number, lead: React.ReactNode) => { const p = d.pts[i], free = p.t === 'num' || p.t === 'pct' || p.t === 'pctl'; return <div key={i} className={s.point}>{lead}
    <Dropdown {...calm} size="small" style={{ minWidth: 0 }} aria-label={t('Art der Grenze')} value={pointName(p.t, !i)} selectedOptions={[p.t]} onOptionSelect={(_, x) => point(i, { t: x.optionValue as Point['t'], v: ['num', 'pct', 'pctl'].includes(x.optionValue!) ? p.v ?? '0' : undefined })}>{types(i).map(y => <Option key={y} value={y}>{pointName(y, !i)}</Option>)}</Dropdown>
    {free ? <PointInput key={d.kind + i} {...calm} value={pointValue(p)} label={t('Wert')} onValue={v => point(i, { v: readPoint(v) })} /> : <span />}</div> }
  return <div ref={panel} className={s.panel} role="region" aria-label={t('Bedingte Formatierung')} data-conds="edit" onMouseDown={e => e.stopPropagation()}
    onKeyDown={e => { const el = e.target as HTMLElement; if (e.key === 'Escape') { e.stopPropagation(); c.toList() } else if (e.key === 'Enter' && el.tagName === 'INPUT' && el.getAttribute('role') !== 'combobox' && (el as HTMLInputElement).type !== 'color' && typeof now !== 'string') { e.preventDefault(); e.stopPropagation(); c.save() } else if (!(e.ctrlKey || e.metaKey)) e.stopPropagation() }}>
    <div className={mergeClasses(s.head, !!g.sheet.conds && s.headBack)}>{g.sheet.conds && <Button appearance="subtle" icon={<ArrowLeft20Regular />} aria-label={t('Alle Regeln')} title={t('Alle Regeln')} onClick={c.toList} />}<span style={{ flex: 1 }}>{t('Bedingte Formatierung')}</span><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={c.shut} /></div>
    <div className={s.body}>
      <Field label={t('Formatieren, wenn')}><Dropdown {...calm} style={{ minWidth: 0 }} value={kindName(d.kind)} selectedOptions={[d.kind]} onOptionSelect={(_, x) => kind(x.optionValue as Kind)}>{GROUPS.map(([n, l]) => <OptionGroup key={n} label={groupName(n)}>{l.map(k => <Option key={k} value={k}>{kindName(k)}</Option>)}</OptionGroup>)}</Dropdown></Field>
      {d.kind === 'cell' && <>
        <Field label={t('Vergleich')}><Dropdown {...calm} style={{ minWidth: 0 }} value={opName(d.op)} selectedOptions={[d.op]} onOptionSelect={(_, x) => c.change({ op: x.optionValue as Compare })}>{COMPARES.map(o => <Option key={o} value={o}>{opName(o)}</Option>)}</Dropdown></Field>
        <div className={two(d.op) ? s.pair : undefined}>{range('a', two(d.op) ? t('table|Von') : t('Wert'))}{two(d.op) && range('b', t('table|Bis'))}</div>
      </>}
      {['text', 'textNot', 'textStart', 'textEnd'].includes(d.kind) && range('a', t('table|Text'))}
      {d.kind === 'date' && <Field label={t('Zeitraum')}><Dropdown {...calm} style={{ minWidth: 0 }} value={periodName(d.when)} selectedOptions={[d.when]} onOptionSelect={(_, x) => c.change({ when: x.optionValue as Period })}>{PERIODS.map(p => <Option key={p} value={p}>{periodName(p)}</Option>)}</Dropdown></Field>}
      {(d.kind === 'top' || d.kind === 'low') && <Field label={t('Anzahl')}><FieldGroup style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Input {...calm} aria-label={t('Anzahl')} type="number" min={1} value={d.top} style={{ width: 96 }} onChange={(_, x) => c.change({ top: x.value })} /><Checkbox label={t('Prozent der Werte')} checked={d.pct} onChange={(_, x) => c.change({ pct: !!x.checked })} /></FieldGroup></Field>}
      {d.kind === 'formula' && <Field label={t('Formel, die WAHR ergeben muss')}><Input {...calm} value={d.a} placeholder="=$K4>1000" onChange={(_, x) => c.change({ a: x.value })} /></Field>}
      {d.kind === 'scale' && <Field label={t('Farben')}><div>
        <div className={s.choices} style={{ marginBottom: 8 }}>{SCALES.map(x => <button key={x.join()} type="button" aria-label={scaleName(x)} title={scaleName(x)} className={mergeClasses(s.choice, x.join() === d.pts.map(p => p.c).join() && s.chosen)} onClick={() => c.change({ pts: scalePoints(x) })}><Chip c={{ k: 'scale', pts: scalePoints(x) }} /></button>)}</div>
        {d.pts.map((p, i) => row(i, well(p.c, t('table|Farbe'), v => point(i, { c: v }))))}</div></Field>}
      {d.kind === 'bar' && <>
        <Field label={t('Farben')}><div><div className={s.choices} style={{ marginBottom: 8 }}>{BARS.map(x => <button key={x} type="button" aria-label={barName(x, d.solid)} title={barName(x, d.solid)} className={mergeClasses(s.choice, x === d.c && s.chosen)} onClick={() => c.change({ c: x })}><Chip c={{ k: 'bar', c: x, ...(d.solid ? { solid: true as const } : {}) }} /></button>)}</div>
          <div className={s.tools}><label className={s.color}>{well(d.c, t('Positive Werte'), v => c.change({ c: v }))}{t('Positive Werte')}</label><label className={s.color}>{well(d.neg, t('Negative Werte'), v => c.change({ neg: v }))}{t('Negative Werte')}</label></div></div></Field>
        <Field label={t('Grenzen')}><div>{row(0, <span className={s.say}>{t('table|Von')}</span>)}{row(1, <span className={s.say}>{t('table|Bis')}</span>)}</div></Field>
        <div><Checkbox label={t('Farbverlauf')} checked={!d.solid} onChange={(_, x) => c.change({ solid: !x.checked })} /><br /><Checkbox label={t('Werte anzeigen')} checked={!d.bare} onChange={(_, x) => c.change({ bare: !x.checked })} /></div>
      </>}
      {d.kind === 'icons' && <>
        <Field label={t('Symbole')}><Dropdown {...calm} style={{ minWidth: 0 }} button={<Icons set={d.set} rev={d.rev} />} aria-label={setName(d.set)} value={setName(d.set)} selectedOptions={[d.set]} onOptionSelect={(_, x) => c.change({ set: x.optionValue!, pts: ICONS[x.optionValue!].length === d.pts.length ? d.pts : evenPoints(x.optionValue!) })}>{Object.keys(ICONS).map(k => <Option key={k} value={k} text={setName(k)}><Icons set={k} /></Option>)}</Dropdown></Field>
        <Field label={t('Ab diesem Wert')}><div>{d.pts.slice(1).map((_, j) => row(j + 1, <span style={{ width: 18, height: 18 }}><Glyph set={d.set} i={d.rev ? d.pts.length - 2 - j : j + 1} /></span>)).reverse()}</div></Field>
        <div><Checkbox label={t('Reihenfolge umkehren')} checked={d.rev} onChange={(_, x) => c.change({ rev: !!x.checked })} /><br /><Checkbox label={t('Werte anzeigen')} checked={!d.bare} onChange={(_, x) => c.change({ bare: !x.checked })} /></div>
      </>}
      {!visual(d.kind) && <Field label={t('Darstellung')}><FieldGroup>
        <div className={s.choices} style={{ marginBottom: 8 }}>{PRESETS.map((x, i) => <button key={i} type="button" aria-label={t('Darstellung {n}', { n: i + 1 })} className={mergeClasses(s.choice, JSON.stringify(x) === JSON.stringify(d.st) && s.chosen)} onClick={() => c.change({ st: x })}><Chip c={{ k: 'cell', s: x }} /></button>)}</div>
        <div className={s.tools}>
          <Checkbox label={t('Füllung')} checked={!!d.st.bg} onChange={(_, x) => look({ bg: x.checked ? '#FFF2CC' : undefined })} />{d.st.bg && well(d.st.bg, t('Füllung'), v => look({ bg: v }))}
          <Checkbox label={t('Schriftfarbe')} checked={!!d.st.c} onChange={(_, x) => look({ c: x.checked ? '#C00000' : undefined })} />{d.st.c && well(d.st.c, t('Schriftfarbe'), v => look({ c: v }))}
          <span style={{ display: 'flex', gap: 2 }}>{([['b', t('Fett'), TextBold20Regular], ['i', t('Kursiv'), TextItalic20Regular], ['u', t('Unterstrichen'), TextUnderline20Regular], ['st', t('Durchgestrichen'), TextStrikethrough20Regular]] as const).map(([k, label, I]) => <ToggleButton key={k} appearance="subtle" icon={<I />} checked={!!d.st[k]} aria-label={label} title={label} onClick={() => look({ [k]: d.st[k] ? undefined : true })} />)}</span>
        </div></FieldGroup></Field>}
      {off && <div className={s.say} data-base="">{t('Die Formel ist für Zelle {cell} geschrieben.', { cell: off })}</div>}
      {range('on', t('Gilt für'))}
      {!visual(d.kind) && <Checkbox label={t('Weitere Regeln nicht mehr prüfen, wenn diese zutrifft')} checked={d.stop} onChange={(_, x) => c.change({ stop: !!x.checked })} />}
    </div>
    <div className={s.foot}>
      {d.id && <Button appearance="subtle" icon={<Delete20Regular style={{ color: tone.remove }} />} onClick={() => c.remove(d.id!)}>{t('Entfernen')}</Button>}
      <Text size={200} role="status" style={{ flex: 1, minWidth: 0, color: tokens.colorNeutralForeground2 }}>{typeof now === 'string' ? now : ''}</Text>
      <Button data-apply="" appearance="primary" disabled={typeof now === 'string'} onClick={c.save}>{t('Anwenden')}</Button>
    </div>
  </div>
}
export const Icons = ({ set, rev }: { set: string; rev?: boolean }) => <span style={{ display: 'flex', gap: 4 }}>{ICONS[set].map((_, i, l) => <span key={i} style={{ width: 18, height: 18 }}><Glyph set={set} i={rev ? l.length - 1 - i : i} /></span>)}</span>
/** Behält beim Schreiben den eigenen Text, etwa „12,“ */
function PointInput({ value, label, onValue, onFocus }: { value: string; label: string; onValue: (v: string) => void; onFocus: () => void }) {
  const own = useRef<HTMLInputElement>(null)
  return <Input size="small" style={{ minWidth: 0 }} input={{ ref: own }} aria-label={label} defaultValue={value} onFocus={onFocus} onChange={(_, x) => onValue(x.value)} />
}
