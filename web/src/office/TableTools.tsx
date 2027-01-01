// [feature:tableformat]
// Tabellen im Raster und im Menüband: anlegen, Reiter „Tabellenentwurf“, Vorlagen, Summenauswahl, Griff an der Ecke. Was sie tun, steht in tabOps.ts.
import { Button, Checkbox, Input, Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { TableDismiss20Regular, ChevronDown16Filled, ChevronDown16Regular, Table20Regular, Table24Regular, TableDismiss24Regular, TableMultiple20Regular, TableResizeRow20Regular, TableSettings20Regular, TableSimple24Regular, TextBulletListSquare20Regular, type FluentIcon } from '@fluentui/react-icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'
import { useIsMobile } from '../shell/mobile'
import { RibbonButton, RibbonDivider } from '../shell/Ribbon'
import { type CellStyle, cellStyleOps } from './cellStyles.ts'
import { compute } from './compute.ts'
import { movedSel } from './follow.ts'
import { keyOf } from './formula.ts'
import { Flyout, Heading, pointing, Strip, Tile } from './Gallery'
import { at, type Box, type Pos, type Selection } from './grid.ts'
import { visible } from './hide.ts'
import type { TableStyle } from './runs.ts'
import { apply as applied, MAX_COLS, MAX_ROWS, type Op, type Sheet, type Style, type Table, type Values } from './table.ts'
import { CreateDialog, DuplicatesDialog, SizeDialog } from './TableDialogs'
import type { GridControl, State } from './TableGrid'
import { tableView, type TableCellLook } from './tableLook.ts'
import { tablePreview } from './tablePreview.ts'
import { DEFAULT_STYLE, type Edge, TABLE_STYLES } from './tableStyles.ts'
import { tableFormat } from './tabMode.ts'
import { addRow, blocked, createTable, duplicateOps, filterButtonOps, headOps, ownTableStyles, proposeTable, type Refusal, refused, renameTable, resizeOps, setTotal, styleOps, toRangeOps, TOTAL_FNS, totalFn, totalOps, WHY } from './tabOps.ts'
import { spotAt, spotOf, spotsOf, type TabSpot } from './tabRows.ts'
import { sections } from './ribbon/commandsIn.ts' // [feature:officeribbon]
import { useTones } from './tones.ts'

const useStyles = makeStyles({
  two: { display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '4px', flexShrink: 0, padding: '0 2px' },
  touch: { display: 'flex', alignItems: 'center', gap: '2px', height: '40px', flexShrink: 0 },
  small: { justifyContent: 'flex-start', height: '32px', minWidth: 0, padding: '0 8px 0 6px', fontWeight: 400, fontSize: '13px', whiteSpace: 'nowrap' },
  iconTouch: { minWidth: '40px', width: '40px', height: '40px', padding: 0 },
  name: { width: '156px', minWidth: 0 }, nameWide: { width: '100%', minWidth: 0 }, nameBad: { outline: `1px solid ${tokens.colorPaletteRedBorder2}` },
  checks: { display: 'grid', gridTemplateRows: '32px 32px', gridAutoFlow: 'column', gap: '4px 2px', alignContent: 'center', flexShrink: 0, '& label': { fontSize: '13px', whiteSpace: 'nowrap', padding: '6px 6px 6px 2px' } },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(7, 60px)', gap: '8px', '@media (max-width: 640px)': { gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '8px 6px' } },
  img: { display: 'block', width: '100%', height: '100%' },
  under: { marginTop: '12px', borderTop: `1px solid ${tokens.colorNeutralStroke2}`, paddingTop: '6px' },
  grip: { position: 'absolute', width: '14px', height: '14px', zIndex: 2, cursor: 'nwse-resize', touchAction: 'none', '::after': { content: '""', position: 'absolute', right: 0, bottom: 0, width: '7px', height: '7px', backgroundColor: tokens.colorBrandBackground, clipPath: 'polygon(100% 0, 100% 100%, 0 100%, 0 60%, 60% 60%, 60% 0)' } },
  arrowTouch: { '::before': { content: '""', position: 'absolute', inset: '-5px' } },
  gripTouch: { '::after': { width: '11px', height: '11px' }, '::before': { content: '""', position: 'absolute', inset: '-10px -20px -20px -10px' } },
  arrow: { position: 'absolute', boxSizing: 'border-box', minWidth: 0, padding: 0, border: '1px solid #8a8886', borderRadius: '5px', backgroundColor: '#fff', color: '#1b1b1b', boxShadow: '0 1px 4px rgba(0,0,0,.25)', ':hover': { backgroundColor: '#edebe9', color: '#1b1b1b' }, ':hover:active': { backgroundColor: '#e1dfdd', color: '#1b1b1b' } },
  headText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
})
const same = (a: Box, b: Box) => a.r1 === b.r1 && a.r2 === b.r2 && a.c1 === b.c1 && a.c2 === b.c2
export type Part = 'head' | 'total' | 'rs' | 'cs' | 'fc' | 'lc' | 'fb'
type Open = { k: 'new'; start: { box: Box; head: boolean }; style?: string | null } | { k: 'size' | 'dup'; name: string }

interface Uses {
  st: { current: State }; set: (x: Partial<State>) => void; sheetNow: () => Sheet; apply: (ops: Op[], more?: Partial<State>) => void
  table: Table; values: Values; sheet: Sheet; hidden: ReadonlySet<number>; offR: ReadonlySet<number>; offCols: ReadonlySet<number>; write: boolean; off: boolean
  focusGrid: () => void; commit: () => void; onNote: (x: string) => void; range: (min?: number) => Box | null; visibleOps: (ops: Op[]) => Op[]; select: (x: Selection) => void; show: (p: Pos) => void; boxOf: (x: Selection) => Box
  drag: (move: (p: Pos, e: PointerEvent, by: { x: number; y: number }) => void, done?: (ok: boolean) => void) => void
}
/** Tabellen des gezeigten Blatts und was sich mit ihnen machen lässt */
export function useTabs({ st, set, sheetNow, apply, table, values, sheet, hidden, offR, offCols, write, off, focusGrid, commit, onNote, range, visibleOps, select, show, boxOf, drag }: Uses) {
  const on = tableFormat() && !off, view = useMemo(() => on ? tableView(table, sheet, hidden) : null, [on, table, sheet, hidden])
  const { a } = st.current.sel, now = view?.tableAt(a.row, a.col) ?? null
  /** Vorlage, auf die in der Auswahl gerade gezeigt wird (null: ohne Vorlage). Nur das Bild des Blatts folgt ihr; Tabelle, Verlauf und Speichern bleiben unberührt */
  const [trial, setTrial] = useState<{ sheet: string; name: string; n: string | null } | null>(null), late = useRef<number | undefined>(undefined)
  const shown = useMemo(() => {
    const x = trial && view && trial.sheet === sheet.id && now?.name === trial.name ? view.tables.find(y => y.name === trial.name) : null
    if (!trial || !x || (x.n.ts?.n ?? null) === trial.n) return view
    return tableView(styleOps(table, trial.name, { n: trial.n }).reduce(applied, table), sheet, hidden)
  }, [trial, view, now?.name, table, sheet, hidden])
  /** Vorschau zeigen; undefined: wieder das eigene Aussehen, kurz verzögert, damit es zwischen zwei Kacheln nicht aufblitzt */
  const tryStyle = useCallback((n: string | null | undefined) => {
    window.clearTimeout(late.current)
    if (n === undefined) { late.current = window.setTimeout(() => setTrial(null), 120); return }
    const x = spotAt(spotsOf(st.current.table, sheetNow().id), st.current.sel.a.row, st.current.sel.a.col)
    setTrial(x && write && on ? { sheet: sheetNow().id, name: x.name, n } : null)
  }, [on, write]) // eslint-disable-line react-hooks/exhaustive-deps
  const endTrial = useCallback(() => { window.clearTimeout(late.current); setTrial(null) }, [])
  useEffect(() => () => window.clearTimeout(late.current), [])
  const [open, setOpen] = useState<Open | null>(null), [sizing, setSizing] = useState<{ name: string; box: Box; bad: boolean } | null>(null), [picking, setPicking] = useState(false)
  // Eine andere Zelle: Auswahl der Summe schließen
  useEffect(() => setPicking(false), [a.row, a.col, sheet.id])
  const fresh = () => { const x = st.current.table; return { t: x, v: x === table ? values : compute(x) } }
  const here = (t = st.current.table): TabSpot | null => on ? spotAt(spotsOf(t, sheetNow().id), st.current.sel.a.row, st.current.sel.a.col) : null
  const done = (r: { ops: Op[] } | Refusal, more?: (now: Table) => Partial<State>): boolean => {
    if (refused(r)) { onNote(t(WHY[r.why])); return false }
    if (r.ops.length) { apply(r.ops); if (more) set(more(st.current.table)) }
    return true
  }
  const back = () => setTimeout(focusGrid)
  const isEmpty = (b: Box) => { const v = values[sheet.id], s = sheetNow(); for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) { const k = keyOf(r, c), x = v?.get(k); if (x != null && x !== '' || s.cells[k]?.f !== undefined) return false } return true }
  const make = (box: Box, head: boolean, style?: string | null) => {
    const { t: x, v } = fresh(), r = createTable(x, v, sheetNow(), box, { head, style })
    if (done(r) && !refused(r)) { select({ a: { row: r.box.r1, col: r.box.c1 }, f: { row: r.box.r2, col: r.box.c2 } }); show({ row: r.box.r1, col: r.box.c1 }) }
  }
  const create = (style?: string | null) => {
    if (!on || !write) return
    commit()
    const { t: x, v } = fresh(), s = sheetNow()
    if (here(x)) return
    setOpen({ k: 'new', start: proposeTable(x, v, s, boxOf(st.current.sel)), style })
  }
  /** Vorlage gewählt: in einer Tabelle deren Aussehen, sonst eine neue. Eine leere Fläche wird ohne Rückfrage genau so Tabelle */
  const style = (n: string | null) => {
    endTrial()
    if (!on || !write) return
    commit()
    const x = here(), b = boxOf(st.current.sel)
    if (x) { done({ ops: styleOps(st.current.table, x.name, { n }) }); return }
    const { t: y, v } = fresh()
    if (!st.current.sel.whole && b.r2 > b.r1 && (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1) <= 200000 && isEmpty(b) && !blocked(y, v, sheetNow(), b)) { make(b, false, n); return }
    create(n)
  }
  /** Die Auswahl bleibt bei ihrer Zelle, auch wenn eine Zeile dazukommt, und in der Tabelle, wenn ihre Zeile entfällt */
  const kept = (ops: Op[], name: string) => (now: Table): Partial<State> => {
    let sel = ops.reduce((x, o) => o.t === 'ins' || o.t === 'del' ? movedSel(x, o, sheetNow().id) : x, st.current.sel)
    const x = spotOf(now, name)
    if (x && sel.a.row === sel.f.row && sel.a.col >= x.box.c1 && sel.a.col <= x.box.c2 && (sel.a.row === x.box.r1 - 1 || sel.a.row === x.box.r2 + 1)) sel = at(sel.a.row < x.box.r1 ? x.box.r1 : x.box.r2, sel.a.col)
    return { sel }
  }
  const turn = (p: Part, to: boolean) => {
    const { t: x, v } = fresh(), y = here(x)
    if (!y || !write) return
    if (p === 'fb') { done({ ops: filterButtonOps(x, y.name, to) }); return }
    if (p !== 'head' && p !== 'total') { done({ ops: styleOps(x, y.name, { [p]: to }) }); return }
    const r = p === 'head' ? headOps(x, v, y.name, to) : totalOps(x, v, y.name, to)
    done(r, refused(r) ? undefined : kept(r.ops, y.name))
  }
  const has = (x: TabSpot, p: Part): boolean => p === 'head' ? x.head >= 0 : p === 'total' ? x.total >= 0 : p === 'fb' ? !!x.n.fb && x.head >= 0 : !!x.n.ts?.[p]
  const toRange = () => { const { t: x, v } = fresh(), y = here(x); if (y && write && done({ ops: toRangeOps(x, v, y.name) })) onNote(t('In einen normalen Bereich umgewandelt.')) }
  const ask = (k: 'size' | 'dup') => { commit(); const x = here(); if (x && write) setOpen({ k, name: x.name }) }
  const rename = (name: string, to: string) => done(renameTable(st.current.table, name, to))
  const resize = (name: string, box: Box) => { const { t: x, v } = fresh(); done(resizeOps(x, v, name, box), y => { const z = spotOf(y, name), p = st.current.sel.a; return z && (p.row < z.box.r1 || p.row > z.box.r2 || p.col < z.box.c1 || p.col > z.box.c2) && now?.name === name ? { sel: at(z.box.r2, z.box.c2) } : {} }) }
  const cellStyle = (x: CellStyle) => { const b = range(100); if (b) apply(visibleOps(cellStyleOps(sheetNow(), [b], x))) }
  /** Tab in einer Tabelle: am Ende der Zeile in die nächste, in der letzten Zelle mit einer neuen Zeile. Liefert die Spalte, in der es weitergeht */
  const tab = (p: Pos, left: boolean): number | null => {
    const x = st.current.table, y = on && write ? spotAt(spotsOf(x, sheetNow().id), p.row, p.col) : null
    if (!y) return null
    const c1 = visible(y.box.c1, 1, offCols, MAX_COLS), c2 = visible(y.box.c2, -1, offCols, MAX_COLS)
    if (left) { const r = visible(p.row - 1, -1, offR, MAX_ROWS); if (p.col !== c1 || p.row <= y.box.r1 || r < y.box.r1) return null; select(at(r, c2)); return c1 }
    if (p.col !== c2 || p.row === y.total) return null
    const next = visible(p.row + 1, 1, offR, MAX_ROWS)
    if (next > p.row && next <= y.r2) { select(at(next, c1)); return c1 }
    const r = addRow(x, fresh().v, y.name)
    if (refused(r)) { onNote(t(WHY[r.why])); return c1 }
    apply(r.ops, { sel: at(r.row, c1) }); show({ row: r.row, col: c1 })
    return c1
  }
  /** Griff an der Ecke: Es zählt die Richtung, in die weiter gezogen wurde */
  const startSize = (x: TabSpot, e: React.PointerEvent) => {
    if (e.button !== 0 || !write) return
    e.stopPropagation(); e.preventDefault(); commit()
    const { t: y, v } = fresh(), least = x.r1 + (x.total >= 0 ? 1 : 0)
    let to = x.box
    drag((p, _, by) => {
      const box = Math.abs(by.y) >= Math.abs(by.x) ? { ...x.box, r2: Math.max(least, p.row) } : { ...x.box, c2: Math.max(x.box.c1, p.col) }
      if (same(box, to)) return
      to = box; setSizing(same(box, x.box) ? null : { name: x.name, box, bad: !!blocked(y, v, sheetNow(), box, x.name) })
    }, ok => { setSizing(null); if (ok && !same(to, x.box)) resize(x.name, to); focusGrid() })
  }
  const total = (n: number) => { const x = here(); if (x && write) apply(setTotal(st.current.table, x.name, st.current.sel.a.col, n)); back() }
  const close = () => { setOpen(null); back() }, spot = open && open.k !== 'new' ? spotOf(table, open.name) : null
  const dialogs = !open ? null : open.k === 'new' ? <CreateDialog table={table} values={values} sheet={sheet.id} start={open.start} onClose={close} onOk={(b, h) => { close(); make(b, h, open.style) }} />
    : !spot ? null : open.k === 'size' ? <SizeDialog table={table} values={values} tab={spot} onClose={close} onOk={b => { close(); resize(spot.name, b) }} />
    : <DuplicatesDialog table={table} values={values} tab={spot} onClose={close} onOk={cols => { close(); const { t: x, v } = fresh(), r = duplicateOps(x, v, spot.name, cols); if (done(r, y => { const z = spotOf(y, spot.name); return z && st.current.sel.a.row > z.box.r2 ? { sel: at(z.box.r2, st.current.sel.a.col) } : {} }) && !refused(r)) onNote(!r.removed ? t('Keine Duplikate gefunden.') : r.removed === 1 ? t('1 Duplikat entfernt, {n} Zeilen bleiben.', { n: r.left }) : t('{d} Duplikate entfernt, {n} Zeilen bleiben.', { d: r.removed, n: r.left })) }} />
  return { on, view: shown, now, here, tryStyle, endTrial, create, style, turn, has, toRange, ask, rename, cellStyle, tab, startSize, sizing, total, picking, setPicking, dialogs }
}

// ---------------- Vorlagen ----------------

const label = (n: string | undefined) => { const m = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(n ?? ''); return !m ? n ?? '' : `${m[1] === 'Light' ? t('Hell') : m[1] === 'Medium' ? t('tablestyle|Mittel') : t('Dunkel')} ${m[2]}` }
function useLooks(g: GridControl) {
  const x = g.tabs.now, { n: _, x: __, ...flags } = x?.n.ts ?? { rs: true }, own = ownTableStyles(g.table), theme = g.table.keep?.th
  const list: TableStyle[] = [...own, ...TABLE_STYLES], src = (s: TableStyle, w: number, h: number) => tablePreview({ n: s.n, ...(s.x ? { x: s.x } : {}), ...flags }, theme, w, h, x ? { head: x.head >= 0, total: x.total >= 0 } : {})
  return { list, own, src, now: x?.n.ts?.n, none: !!x && !x.n.ts?.n }
}
function StyleList({ g, close }: { g: GridControl; close: (then: () => void) => void }) {
  const s = useStyles(), { own, src, now, none } = useLooks(g), pick = (n: string | null) => close(g.tabs.now ? g.act(() => g.tabs.style(n)) : () => g.tabs.style(n)), show = (n: string | null) => (on: boolean) => g.tabs.tryStyle(on ? n : undefined)
  // Auswahl geschlossen: Vorschau beenden
  useEffect(() => g.tabs.endTrial, [g.tabs.endTrial])
  const group = (name: string, l: TableStyle[]) => l.length > 0 && <div key={name}><Heading>{name}</Heading><div className={s.grid}>{l.map(x => <Tile key={x.n} label={label(x.n)} on={x.n === now} style={{ height: 44 }} onClick={() => pick(x.n!)} onShow={show(x.n!)}><img className={s.img} src={src(x, 60, 44)} alt="" draggable={false} /></Tile>)}</div></div>
  const of = (k: 'light' | 'medium' | 'dark') => TABLE_STYLES.filter(x => x.group === k)
  return <>{group(t('Aus dieser Datei'), own)}{group(t('Hell'), of('light'))}{group(t('tablestyle|Mittel'), of('medium'))}{group(t('Dunkel'), of('dark'))}
    <div className={s.under}><Button appearance="subtle" icon={<TableSimple24Regular />} disabled={none} onClick={() => pick(null)} {...pointing(show(null))}>{t('Ohne Vorlage')}</Button></div></>
}
const STYLES_WIDTH = 7 * 68 + 34
/** Start: große Schaltfläche mit allen Vorlagen */
export function TableStylesButton({ g }: { g: GridControl }) {
  const tone = useTones()
  return <Flyout title={t('Als Tabelle formatieren')} width={STYLES_WIDTH} onClosed={g.focusGrid} trigger={<RibbonButton icon={<Table24Regular style={{ color: tone.insert }} />} label={t('Als Tabelle formatieren')} onMouseDown={(e: React.MouseEvent) => e.preventDefault()} />}>{close => <StyleList g={g} close={close} />}</Flyout>
}

// ---------------- Reiter Tabellenentwurf ----------------

const OPTIONS = (): [Part, string][] => [['head', t('Überschriftenzeile')], ['total', t('Summenzeile')], ['rs', t('Gebänderte Zeilen')], ['cs', t('Gebänderte Spalten')], ['fc', t('Erste Spalte')], ['lc', t('Letzte Spalte')], ['fb', t('Filterschaltfläche')]]
export function TableName({ g, name, wide }: { g: GridControl; name: string; /** so breit wie der Platz */ wide?: boolean }) {
  const s = useStyles(), mobile = useIsMobile(), [text, setText] = useState(name), r = renameTable(g.table, name, text), bad = refused(r) ? t(WHY[r.why]) : null, skip = useRef(false)
  const leave = (e: React.KeyboardEvent<HTMLInputElement>) => { if (wide) e.currentTarget.blur(); else g.focusGrid() }
  const take = () => { if (skip.current) return; if (bad) setText(name); else if (text.trim() !== name) g.tabs.rename(name, text) }
  return <Input className={mergeClasses(wide ? s.nameWide : s.name, !!bad && s.nameBad)} style={wide ? undefined : { height: mobile ? 36 : 30, ...(mobile ? { width: 128 } : {}) }} value={text} title={bad ?? t('Tabellenname')} aria-label={t('Tabellenname')} aria-invalid={!!bad} spellCheck={false} autoComplete="off" onFocus={e => { skip.current = false; e.currentTarget.select() }} onChange={(_, d) => setText(d.value)} onBlur={take}
    onKeyDown={e => { if (wide && e.key === 'Escape' && text === name) return; e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); if (!bad) { take(); skip.current = true; leave(e) } } else if (e.key === 'Escape') { if (wide) e.preventDefault(); skip.current = true; setText(name); leave(e) } }} />
}
// [feature:officeribbon]
/** part: nur dieser Abschnitt zwischen zwei Trennern, für die Gruppen des gemeinsamen Menübands */
export function TableTab({ g, onPivot, part }: { g: GridControl; onPivot?: () => void; part?: number }) {
// [feature:officeribbon:else]
// export function TableTab({ g, onPivot }: { g: GridControl; onPivot?: () => void }) {
// [/feature:officeribbon]
  const s = useStyles(), mobile = useIsMobile(), tone = useTones(), { list, src, now } = useLooks(g), x = g.tabs.now
  if (!x) return null
  const keep = (e: React.MouseEvent) => e.preventDefault()
  const small = (text: string, I: FluentIcon, color: string, run: () => void) => <Button appearance="subtle" className={mobile ? s.iconTouch : s.small} icon={<I style={{ color }} />} title={text} aria-label={text} onMouseDown={keep} onClick={run}>{mobile ? null : text}</Button>
  const two = (a: React.ReactNode, b: React.ReactNode) => mobile ? <div className={s.touch}>{a}{b}</div> : <div className={s.two}>{a}{b}</div>, able = (p: Part) => p !== 'fb' || x.head >= 0
  // Die gewählte Vorlage ist immer zu sehen
  const i = Math.max(0, list.findIndex(y => y.n === (now ?? DEFAULT_STYLE))), tiles = (n: number) => { const from = Math.max(0, Math.min(Math.floor(i / (2 * n)) * 2 * n, list.length - 2 * n)); return list.slice(from, from + 2 * n).map(y => <Tile key={y.n} label={label(y.n)} on={y.n === now} style={{ width: 44, height: 30 }} onClick={() => g.act(() => g.tabs.style(y.n!))()} onShow={on => g.tabs.tryStyle(on ? y.n! : undefined)}><img className={s.img} src={src(y, 44, 30)} alt="" draggable={false} /></Tile>) }
  // [feature:officeribbon]
  const all = (
  // [feature:officeribbon:else]
  // return (
  // [/feature:officeribbon]
  <>
    {two(<TableName key={x.name} g={g} name={x.name} />, small(t('Größe ändern'), TableResizeRow20Regular, tone.insert, () => g.tabs.ask('size')))}
    <RibbonDivider />
    {two(onPivot && small(t('Mit Pivot zusammenfassen'), TableSettings20Regular, tone.number, onPivot), small(t('Duplikate entfernen'), TableMultiple20Regular, tone.remove, () => g.tabs.ask('dup')))}
    <RibbonButton icon={<TableDismiss24Regular style={{ color: tone.insert }} />} label={t('In Bereich umwandeln')} onMouseDown={keep} onClick={g.act(g.tabs.toRange)} />
    <RibbonDivider />
    {mobile ? <Menu checkedValues={{ o: OPTIONS().filter(([p]) => g.tabs.has(x, p)).map(([p]) => p) }}>
      <MenuTrigger disableButtonEnhancement><Button appearance="subtle" style={{ height: 40, flexShrink: 0 }} icon={<ChevronDown16Regular />} iconPosition="after">{t('Optionen')}</Button></MenuTrigger>
      <MenuPopover><MenuList>{OPTIONS().map(([p, text]) => <MenuItemCheckbox key={p} name="o" value={p} disabled={!able(p)} onClick={g.act(() => g.tabs.turn(p, !g.tabs.has(x, p)))}>{text}</MenuItemCheckbox>)}</MenuList></MenuPopover>
    </Menu> : <div className={s.checks}>{OPTIONS().map(([p, text]) => <Checkbox key={p} label={text} checked={g.tabs.has(x, p)} disabled={!able(p)} onChange={() => g.act(() => g.tabs.turn(p, !g.tabs.has(x, p)))()} />)}</div>}
    <RibbonDivider />
    {/* [feature:officeribbon] */}
    {/* Im gemeinsamen Menüband ist der Knopf schmal: kurzer Name, der ganze steht im Hinweis */}
    <Strip title={t('Tabellenvorlagen')} short={part === undefined ? undefined : t('office|Vorlagen')} icon={<Table24Regular style={{ color: tone.insert }} />} tile={44} cols={[3, 4, 5, 6, 7, 14, 21]} width={STYLES_WIDTH} onClosed={g.focusGrid} tiles={tiles}>{close => <StyleList g={g} close={close} />}</Strip>
    {/* [feature:officeribbon:else] */}
    {/* <Strip title={t('Tabellenvorlagen')} icon={<Table24Regular style={{ color: tone.insert }} />} tile={44} cols={[3, 4, 5, 6, 7, 14, 21]} width={STYLES_WIDTH} onClosed={g.focusGrid} tiles={tiles}>{close => <StyleList g={g} close={close} />}</Strip> */}
    {/* [/feature:officeribbon] */}
  </>
  )
  // [feature:officeribbon]
  return part === undefined ? all : <>{sections(all, y => y.type === RibbonDivider)[part]}</>
  // [/feature:officeribbon]
}

// ---------------- Im Raster ----------------

/** Linien der Tabelle an den Seiten, an denen die Zelle keine eigene hat. x, y bis x2, y2: Zelle in Blattkoordinaten */
export function tableEdges(key: string, e: NonNullable<TableCellLook['e']>, own: Style | undefined, p: { x: number; y: number; x2: number; y2: number }, className: string, m: Box | null, r: number, c: number): JSX.Element[] {
  const line = (k: string, x: Edge | undefined, across: boolean, at_: number) => {
    if (!x) return []
    const w = x.w, from = Math.max(0, at_ - (w > 1 ? 1 : 0)), edge = x.k === 'double' ? { boxSizing: 'border-box' as const, [across ? 'borderTop' : 'borderLeft']: `1px solid ${x.c}`, [across ? 'borderBottom' : 'borderRight']: `1px solid ${x.c}` } : { background: x.c }
    return [<div key={key + 'e' + k} className={className} style={{ ...edge, ...(across ? { left: p.x - 1, width: p.x2 - p.x + 1, top: from, height: w } : { top: p.y - 1, height: p.y2 - p.y + 1, left: from, width: w }) }} />]
  }
  // Im Inneren eines Verbunds keine Linien
  return [...!own?.bt && (!m || m.r1 === r) ? line('t', e.t, true, p.y - 1) : [], ...!own?.bb && (!m || m.r2 === r) ? line('b', e.b, true, p.y2 - 1) : [], ...!own?.bl && (!m || m.c1 === c) ? line('l', e.l, false, p.x - 1) : [], ...!own?.br && (!m || m.c2 === c) ? line('r', e.r, false, p.x2 - 1) : []]
}
/** Griffe an der unteren rechten Ecke der Tabellen in diesem Ausschnitt */
export function TableGrips({ g, r0, r1, c0, c1 }: { g: GridControl; r0: number; r1: number; c0: number; c1: number }) {
  const s = useStyles(), touch = g.touch.current
  if (!g.write || !g.tabs.view || g.edit || g.st.current.mode) return null
  return <>{g.tabs.view.tables.filter(x => x.box.r2 >= r0 && x.box.r2 <= r1 && x.box.c2 >= c0 && x.box.c2 <= c1 && !g.offCols.has(x.box.c2) && (!touch || x.name === g.tabs.now?.name)).map(x => <div key={x.name} data-tablesize={x.name} className={mergeClasses(s.grip, touch && s.gripTouch)} style={{ left: g.ex[x.box.c2 + 1] - 15, top: g.geo.top(x.box.r2 + 1) - 15 }} title={t('Tabellengröße ändern')} onPointerDown={e => g.tabs.startSize(x, e)} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />)}</>
}
/** Pfeil neben der aktiven Zelle der Summenzeile */
export function TotalPick({ g, free }: { g: GridControl; free: boolean }) {
  const s = useStyles(), x = g.tabs.now, { ax, ay, aw, a, geo, view, rw, zoom } = g, touch = g.touch.current
  if (!x || !free || !g.write || a.row !== x.total || g.sel.whole) return null
  const h = geo.height(a.row), size = touch ? 34 : Math.round(Math.min(24 * Math.max(1, zoom), Math.max(18, h - 2))), end = view.left + view.w - rw - 4, left = ax + aw + (touch ? 14 : 6), fn = totalFn(g.table, x.name, a.col)
  return <Menu open={g.tabs.picking} onOpenChange={(_, d) => { if (d.open) g.commit(); g.tabs.setPicking(d.open); if (!d.open) setTimeout(g.focusGrid) }} positioning={{ position: 'below', align: 'end' }} checkedValues={{ n: fn === null ? [] : [String(fn)] }}>
    <MenuTrigger disableButtonEnhancement><Button data-totalpick="" tabIndex={-1} className={mergeClasses(s.arrow, touch && s.arrowTouch)} icon={<ChevronDown16Filled />} style={{ left: left + size <= end ? left : Math.min(ax + aw, end) - size - 4, top: ay + (h - 1 - size) / 2, width: size, height: size, zIndex: a.row < g.fr || a.col < g.fc ? 5 : 3 }} title={t('Summe wählen (Alt+↓)')} aria-label={t('Summe wählen')} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} /></MenuTrigger>
    <MenuPopover onKeyDown={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}><MenuList>{TOTAL_FNS.map(y => <MenuItemCheckbox key={y.n} name="n" value={String(y.n)} onClick={() => { g.tabs.setPicking(false); g.tabs.total(y.n) }}>{t('total|' + y.name)}</MenuItemCheckbox>)}</MenuList></MenuPopover>
  </Menu>
}
/** Einträge im Kontextmenü einer Zelle */
export function TableMenu({ g }: { g: GridControl }) {
  const tone = useTones(), mobile = useIsMobile(), x = g.tabs.now, icon = { color: tone.insert }
  if (!g.tabs.on || !g.write) return null
  if (!x) return <><MenuItem icon={<Table20Regular style={icon} />} secondaryContent={mobile ? undefined : t('Strg+T')} onClick={() => g.tabs.create()}>{t('Als Tabelle formatieren …')}</MenuItem><MenuDivider /></>
  const flip = (p: Part, text: string) => <MenuItem icon={<TextBulletListSquare20Regular style={icon} />} secondaryContent={g.tabs.has(x, p) ? '✓' : undefined} onClick={g.act(() => g.tabs.turn(p, !g.tabs.has(x, p)))}>{text}</MenuItem>
  return <><Menu>
    <MenuTrigger disableButtonEnhancement><MenuItem icon={<Table20Regular style={icon} />}>{t('Tabelle „{name}“', { name: x.name })}</MenuItem></MenuTrigger>
    <MenuPopover><MenuList>
      {flip('total', t('Summenzeile'))}{flip('head', t('Überschriftenzeile'))}
      <MenuDivider />
      <MenuItem icon={<TableResizeRow20Regular style={icon} />} onClick={() => g.tabs.ask('size')}>{t('Tabellengröße ändern …')}</MenuItem>
      <MenuItem icon={<TableMultiple20Regular style={{ color: tone.remove }} />} onClick={() => g.tabs.ask('dup')}>{t('Duplikate entfernen …')}</MenuItem>
      <MenuItem icon={<TableDismiss20Regular style={icon} />} onClick={g.act(g.tabs.toRange)}>{t('In Bereich umwandeln')}</MenuItem>
    </MenuList></MenuPopover>
  </Menu><MenuDivider /></>
}
// [/feature:tableformat]
