// Auswahllisten und Eingaberegeln im Raster: Pfeil und Liste an der Zelle, Prüfen der Eingabe, Hinweis, Bedienfeld und Leiste zum Durchgehen. Rechnung in checks.ts.
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MenuItem, Option, SearchBox, Tab, TabList, Text, Textarea, makeStyles, mergeClasses, tokens } from '@fluentui/react-components'
import { dialogWidth } from './dialogWidth'
import { Add20Regular, CheckboxChecked20Regular, Checkmark20Regular, ChevronDown16Filled, ChevronDown20Regular, ChevronRight20Regular, ChevronUp20Regular, Delete20Regular, Dismiss20Regular, ErrorCircle20Regular, SelectObject20Regular, TextBulletListSquareEdit20Regular } from '@fluentui/react-icons'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lang, t } from '../i18n'
import { useIsMobile } from '../shell/mobile'
import { type Area, areaName, cornerOf, cutAreas, joinAreas, parseAreas, shiftAreas } from './areas.ts'
import { addItem, assign, type Check, checkAt, type CheckKind, type CheckRule, type Compare, COMPARES, evalAt, findItem, fits, type Item, itemsIn, itemsOf, itemText, KINDS, listSources, matching, MAX_ITEMS, misfits, newCheckId, ruleFormula, sourceOf, takeOps } from './checks.ts'
import { colName, fromLocal, isError, keyOf, parse, parseKey, quoteSheet, renameInFormula, shiftFormula, toLocal, type Value } from './formula.ts'
import { at, type Box, clamp, limit, type Pos, type Selection, toContent, usedOf } from './grid.ts'
import { hiddenSet } from './hide.ts'
import { hasHeader, regionAt } from './rows.ts'
import { compute, MAX_COLS, MAX_ROWS, type Op, preview, type Sheet, type Table, type Values } from './table.ts'
import { movedPos } from './follow.ts'
import { transform } from './table.ts'
import type { GridControl, State } from './TableGrid'
import { formatCode, parseText } from './textFormat.ts'
import { useTones } from './tones.ts'

type Target = 'src' | 'on' | 'a' | 'b'
/** Das Bedienfeld mit dem, was darin gerade steht; id: vorhandene Regel */
interface Draft {
  s: string; id: string | null; k: CheckKind; fixed: boolean; src: string; list: string; a: string; b: string; op: Compare; on: string
  full: boolean; quiet: boolean; hint: string; hintTitle: string; bad: 'stop' | 'warn' | 'info' | 'off'; msg: string; msgTitle: string
  /** Feld, das mit der nächsten Auswahl im Raster gefüllt wird */ pick: Target | null; from: Pos | null; more: boolean; /** zum Bereich gesprungen: am Ende zurück zu den Zellen */ went?: boolean
}
interface Ask { s: string; pos: Pos; text: string; ops: Op[]; rule: Check; id: string; add: Op[] | null }
interface Ui { drop: { s: string; key: string } | null; typed: { text: string; at: number }; ask: Ask | null; draft: Draft | null; show: { k: 'rules' | 'bad'; at: number } | null }

/** Bereich eines Feldes in Sicht bringen; text null: der Bereich „Gilt für“. Ohne lesbaren Bereich bleibt die Ansicht stehen. */
export function showArea(env: { current: Pick<CheckEnv, 'set' | 'sheetNow' | 'table' | 'values' | 'onNote' | 'reveal'> }, own: string, text: string | null, on: string, home: Selection | null): boolean {
  const x = env.current, s = x.table.sheets.find(y => y.id === own), areas = parseAreas(on, MAX_ROWS, MAX_COLS) ?? [], p = areas.length ? cornerOf(areas) : { row: 0, col: 0 }
  let to: { sheet: Sheet; box: Box } | null = null
  if (s && text === null && areas.length) to = { sheet: s, box: { r1: areas[0][0], c1: areas[0][1], r2: areas[0][2], c2: areas[0][3] } }
  else if (s && text?.trim()) try { to = sourceOf(x.table, x.values, s, { k: 'list', a: fromLocal(text.trim().replace(/^=/, ''), lang), at: keyOf(p.row, p.col) }, p) } catch { /* noch nicht fertig geschrieben */ }
  if (!to) return false
  const { sheet, box } = to, first = { row: box.r1, col: box.c1 }
  if (sheet.id !== x.sheetNow().id) {
    if (sheet.state) { x.onNote(t('Das Blatt „{name}“ ist ausgeblendet.', { name: sheet.name })); return false }
    x.set({ sheet: sheet.id, sel: sheet.id === own && home ? home : { a: first, f: { row: box.r2, col: box.c2 } }, fill: null, after: null })
  }
  // Erst nach dem Zeichnen: Zeilenhöhen und Spaltenbreiten gehören zum neuen Blatt. Darüber bleibt Platz für die Überschrift und die Leiste am Handy.
  setTimeout(() => env.current.reveal({ row: Math.max(box.r1 - 3, Math.min(box.r1, sheet.freeze?.r ?? 0)), col: box.c1 }, { row: box.r2, col: box.c2 }))
  return true
}

export interface CheckEnv {
  st: { current: State }; set: (x: Partial<State>) => void; sheetNow: () => Sheet; apply: (ops: Op[], more?: Partial<State>) => void; write: boolean; table: Table; values: Values
  focusGrid: () => void; commit: () => boolean; begin: (text: string, bar: boolean, quick: boolean) => void; touch: { current: boolean }; onNote: (text: string) => void; reveal: (p: Pos, to?: Pos) => void
}

export const kindName = (k: CheckKind) => k === 'list' ? t('Auswahlliste') : k === 'num' ? t('table|Zahl') : k === 'int' ? t('Ganze Zahl') : k === 'date' ? t('table|Datum') : k === 'time' ? t('Uhrzeit') : k === 'len' ? t('Textlänge') : k === 'formula' ? t('Eigene Formel') : t('Jeder Wert')
export const opName = (o: Compare) => o === 'between' ? t('table|zwischen') : o === 'outside' ? t('table|nicht zwischen') : o === '=' ? t('table|gleich') : o === '<>' ? t('table|ungleich') : o === '>' ? t('table|größer als') : o === '<' ? t('table|kleiner als') : o === '>=' ? t('table|größer oder gleich') : t('table|kleiner oder gleich')
const two = (o: Compare) => o === 'between' || o === 'outside'
const badName = (b: Draft['bad']) => b === 'stop' ? t('Eingabe ablehnen') : b === 'warn' ? t('Nachfragen') : b === 'info' ? t('Übernehmen und hinweisen') : t('Ohne Meldung übernehmen')
/** Vergleichswert so, wie er eingegeben wird */
const valueText = (k: CheckKind, v: Value): string => v == null || isError(v) ? '' : typeof v !== 'number' ? String(v) : k === 'date' ? formatCode(v, lang === 'de' ? (v % 1 ? 'TT.MM.JJJJ hh:mm' : 'TT.MM.JJJJ') : v % 1 ? 'dd/mm/yyyy hh:mm' : 'dd/mm/yyyy', lang) ?? String(v) : k === 'time' ? formatCode(v, Math.round(v * 86400) % 60 ? 'hh:mm:ss' : 'hh:mm', lang) ?? String(v) : String(Number(v.toPrecision(15))).replace('.', lang === 'de' ? ',' : '.')
const formulaText = (k: CheckKind, f: string | undefined) => f === undefined ? '' : /^-?\d+(\.\d+)?$/.test(f) && k !== 'formula' ? valueText(k, Number(f)) : '=' + toLocal(f, lang)
/** „Datum zwischen 01.01.2026 und 31.12.2026“ */
export function ruleName(tb: Table, values: Values, s: Sheet, x: CheckRule, p: Pos): string {
  const v = (k: 'a' | 'b') => { const f = ruleFormula(x, k, p); return f === undefined ? '' : valueText(x.k, evalAt(tb, values, s, p, f) ?? null) }
  if (x.k === 'list') return x.list ? t('Auswahlliste mit festen Werten') : t('Auswahlliste aus {range}', { range: toLocal(x.a ?? '', lang).replace(/\$/g, '') })
  if (x.k === 'any') return t('Eingabehinweis')
  if (x.k === 'formula') return '=' + toLocal(x.a ?? '', lang)
  const op = x.op ?? 'between'
  return two(op) ? t('{kind} {op} {a} und {b}', { kind: kindName(x.k), op: opName(op), a: v('a'), b: v('b') }) : t('{kind} {op} {a}', { kind: kindName(x.k), op: opName(op), a: v('a') })
}
const onText = (on: Area[]) => on.map(a => areaName(a, MAX_ROWS)).join(lang === 'de' ? '; ' : ', ')
const abs = (b: Box, sheet: string | null) => {
  const pre = sheet === null ? '' : quoteSheet(sheet) + '!', c1 = '$' + colName(b.c1), c2 = '$' + colName(b.c2)
  return pre + (b.r1 === 0 && b.r2 >= MAX_ROWS - 1 ? `${c1}:${c2}` : b.r1 === b.r2 && b.c1 === b.c2 ? `${c1}$${b.r1 + 1}` : `${c1}$${b.r1 + 1}:${c2}$${b.r2 + 1}`)
}

export function useChecks(env: CheckEnv) {
  const x = useRef(env); x.current = env
  const ui = useRef<Ui>({ drop: null, typed: { text: '', at: -1 }, ask: null, draft: null, show: null })
  const put = (y: Partial<Ui>) => { Object.assign(ui.current, y); x.current.set({}) }
  const { st, sheetNow, table, values, write } = env
  const off = !write
  const now = () => { const tb = st.current.table; return { tb, vals: tb === x.current.table ? x.current.values : compute(tb) } }
  /** Regel der aktiven Zelle, solange nur sie ausgewählt ist */
  const here = (): { id: string; rule: Check; key: string; p: Pos } | null => { const { sel } = st.current, r = off || sel.whole ? null : checkAt(sheetNow(), sel.a.row, sel.a.col); return r && { ...r, p: sel.a, key: keyOf(sel.a.row, sel.a.col) } }
  const pickable = (r: { rule: Check } | null) => !!r && r.rule.k === 'list' && !r.rule.quiet

  // ---------------- Liste an der Zelle ----------------

  const cur = here(), own = st.current.edit?.sheet === sheetNow().id ? st.current.edit : null
  const items = useMemo(() => cur?.rule.k === 'list' ? itemsOf(table, values, sheetNow(), cur.rule, cur.p) : [], [table, values, cur?.id, cur?.key, st.current.sheet]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Beim Schreiben: Einträge zum Getippten */
  const typing = own && cur && pickable(cur) && own.text !== own.was && own.text !== '' && own.text[0] !== '=' && !own.text.includes('\n') ? own : null
  const found = typing ? matching(items, typing.text, lang) : []
  const strict = !!cur && cur.rule.bad === undefined
  const chosen = typing ? ui.current.typed.text === typing.text ? ui.current.typed.at : strict && found.length ? 0 : -1 : -1
  const open = (): boolean => { const r = here(); if (!pickable(r)) return false; x.current.commit(); put({ drop: { s: sheetNow().id, key: r!.key } }); return true }
  const close = (focus = true) => { if (ui.current.drop) { put({ drop: null }); if (focus) x.current.focusGrid() } }
  const take = (i: Item) => { const r = here(); if (!r) return; put({ drop: null }); x.current.apply(takeOps(sheetNow(), r.key, i), { edit: null, fill: null }); x.current.focusGrid() }
  const itemFrom = (text: string): Item | null => { const c = toContent(text.trim(), lang, undefined); return c.c?.v === undefined || c.c.v === '' ? null : { v: c.c.v, ...(c.nf ? { nf: c.nf } : {}) } }
  /** Schritte, um einen neuen Wert an die Liste zu hängen und in die Zelle zu schreiben */
  const adding = (text: string): Op[] | null => {
    const r = here(), i = text[0] === '=' ? null : itemFrom(text)
    if (!r || !i || r.rule.k !== 'list') return null
    const { tb, vals } = now(), ops = !findItem(itemsOf(tb, vals, sheetNow(), r.rule, r.p), i.v, text, lang) && addItem(tb, vals, sheetNow(), r.id, r.p, i)
    return ops ? [...ops, ...takeOps(sheetNow(), r.key, i)] : null
  }
  const add = (text: string) => { const ops = adding(text); if (!ops) return; put({ drop: null }); x.current.apply(ops, { edit: null, fill: null }); x.current.focusGrid() }
  /** Tasten beim Schreiben; true: erledigt */
  const typeKey = (e: React.KeyboardEvent): boolean => {
    if (!typing || e.ctrlKey || e.metaKey || e.altKey) return false
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) { e.preventDefault(); e.stopPropagation(); const n = Math.min(found.length, SHOWN); put({ typed: { text: typing.text, at: chosen < 0 ? e.key === 'ArrowDown' ? 0 : n - 1 : (chosen + (e.key === 'ArrowDown' ? 1 : n - 1)) % n } }); return true }
    // Enter und Tab übernehmen den gewählten Eintrag und gehen wie sonst weiter
    if ((e.key === 'Enter' || e.key === 'Tab') && chosen >= 0 && found[chosen]) st.current.edit = { ...typing, text: found[chosen].text }
    return false
  }

  // ---------------- Eingabe prüfen ----------------

  /** Eingabe in eine Zelle: die Schritte, gegebenenfalls in der Schreibweise der Liste; null: nicht übernommen, es wird nachgefragt */
  const guard = (sh: Sheet, pos: Pos, text: string, ops: Op[]): Op[] | null => {
    const r = checkAt(sh, pos.row, pos.col), key = keyOf(pos.row, pos.col)
    if (!r) return ops
    const { tb, vals } = now(), val = ops.find((o): o is Extract<Op, { t: 'val' }> => o.t === 'val'), c = val?.c[key], v = !c ? null : c.f !== undefined ? preview(tb, vals, sh.id, key, c.f) : c.v ?? null
    if (r.rule.k === 'list' && c?.f === undefined && v !== null) { const i = findItem(itemsOf(tb, vals, sh, r.rule, pos), v, text, lang); if (i) return i.v === v ? ops : takeOps(sh, key, i) }
    if (r.rule.bad === 'off' || fits(tb, vals, sh, r.rule, pos, v)) return ops
    if (r.rule.bad === 'info') { x.current.onNote(r.rule.msg ?? why(sh, r.rule, pos, text)); return ops }
    const i = c?.f === undefined && r.rule.k === 'list' ? itemFrom(text) : null, more = i && addItem(tb, vals, sh, r.id, pos, i)
    put({ ask: { s: sh.id, pos, text, ops, rule: r.rule, id: r.id, add: more && i ? [...more, ...takeOps(sh, key, i)] : null } })
    return null
  }
  const why = (sh: Sheet, rule: Check, p: Pos, text: string) => {
    const { tb, vals } = now()
    if (text === '') return t('Die Zelle darf nicht leer sein.')
    return rule.k === 'list' ? t('„{value}“ steht nicht in der Auswahlliste.', { value: text }) : t('„{value}“ ist hier nicht zulässig.', { value: text }) + (rule.k === 'formula' ? '' : ' ' + t('Zulässig: {rule}.', { rule: ruleName(tb, vals, sh, rule, p) }))
  }
  /** Nach dem Einfügen aus anderen Programmen: wie viele Werte nicht passen */
  const pasted = (b: Box) => { const sh = sheetNow(); if (!sh.checks) return; const { tb, vals } = now(), n = misfits(tb, vals, sh).filter(k => { const p = parseKey(k); return p.row >= b.r1 && p.row <= b.r2 && p.col >= b.c1 && p.col <= b.c2 }).length; if (n) x.current.onNote(n === 1 ? t('Ein eingefügter Wert passt nicht zu seiner Eingaberegel.') : t('{n} eingefügte Werte passen nicht zu ihren Eingaberegeln.', { n })) }

  // ---------------- Bedienfeld ----------------

  const draft = ui.current.draft, change = (y: Partial<Draft>) => { if (ui.current.draft) put({ draft: { ...ui.current.draft, ...y } }) }
  const boxSel = (s: Selection): Box => ({ r1: Math.min(s.a.row, s.f.row), r2: s.whole === 'col' || s.whole === 'all' ? MAX_ROWS - 1 : Math.max(s.a.row, s.f.row), c1: Math.min(s.a.col, s.f.col), c2: s.whole === 'row' || s.whole === 'all' ? MAX_COLS - 1 : Math.max(s.a.col, s.f.col) })
  const toDraft = (s: Sheet, id: string | null, rule: CheckRule, on: Area[]): Draft => {
    const p = cornerOf(on), fa = ruleFormula(rule, 'a', p), fb = ruleFormula(rule, 'b', p), l = rule.k === 'list'
    return { s: s.id, id, k: rule.k, fixed: !!rule.list, src: l && fa !== undefined ? '=' + toLocal(fa, lang) : '', list: rule.list ? rule.list.map(i => itemText(i, lang)).join('\n') : '', a: l ? '' : formulaText(rule.k, fa), b: formulaText(rule.k, fb), op: rule.op ?? 'between', on: onText(on),
      full: !!rule.full, quiet: !!rule.quiet, hint: rule.hint ?? '', hintTitle: rule.hintTitle ?? '', bad: rule.bad ?? 'stop', msg: rule.msg ?? '', msgTitle: rule.msgTitle ?? '', pick: null, from: null, more: !!(rule.hint || rule.msg || rule.full || rule.quiet || rule.bad) }
  }
  /** Auswahl, von der aus das Bedienfeld geöffnet wurde. Wer die Werte auf einem anderen Blatt markiert hat, steht danach wieder dort. */
  const home = useRef<Selection | null>(null)
  const back = (d: Draft | null) => { const sel = home.current; if (d && sel && st.current.table.sheets.some(y => y.id === d.s) && (d.s !== sheetNow().id || d.went)) { x.current.set({ sheet: d.s, sel, fill: null }); setTimeout(() => x.current.reveal(sel.f)) } setTimeout(() => x.current.focusGrid()) }
  /** Markieren einschalten und zeigen, wo der Bereich des Feldes liegt, auch auf einem anderen Blatt */
  const aim = (k: Target) => { const d = ui.current.draft; if (d) change({ pick: k, from: null, ...(showArea(x, d.s, k === 'on' ? null : d[k], d.on, home.current) ? { went: true } : {}) }) }
  /** Bedienfeld für die Auswahl: ihre Regel, sonst eine neue Auswahlliste mit einem Vorschlag aus den vorhandenen Werten */
  const edit = (k?: CheckKind) => {
    x.current.commit(); home.current = st.current.sel
    const sh = sheetNow(), { tb, vals } = now(), v = vals[sh.id], sel = st.current.sel, b = boxSel(sel)
    const old = Object.entries(sh.checks ?? {}).find(([, r]) => !cutAreas([[b.r1, b.c1, b.r2, b.c2]], r.on).length)
    if (old) { put({ show: null, draft: toDraft(sh, old[0], old[1], old[1].on) }); return }
    // Ganze Spalte: die Überschrift bleibt ohne Regel
    if (sel.whole === 'col') { const first = limit(b, usedOf(sh), 'col'); let r = 0; while (r < first.r2 && (v.get(keyOf(r, b.c1)) ?? '') === '') r++; const around = regionAt(v, r, b.c1); if (around && hasHeader(sh, v, around)) b.r1 = around.r1 + 1 }
    const on: Area = [b.r1, b.c1, b.r2, b.c2], d = toDraft(sh, null, { k: k ?? 'list' }, [on])
    if (!k || k === 'list') {
      const have = itemsIn(sh, vals, { ...b, c2: b.c1 }, 200), best = have.length ? listSources(tb, vals, sh, have, (s, y) => abs(y, s.name))[0] : undefined
      if (best && best.score >= .8) d.src = '=' + toLocal(best.ref, lang)
      else if (have.length) { d.fixed = true; d.list = have.map(i => itemText(i, lang)).join('\n') }
    }
    put({ show: null, draft: d })
  }
  const shut = () => { const d = ui.current.draft; put({ draft: null }); back(d) }
  /** Auswahl im Raster füllt das gewählte Feld; true: verbraucht */
  const point = (s: Selection): boolean => {
    const d = ui.current.draft
    if (!d?.pick) return false
    let b = boxSel(s), from = d.from
    // Mit dem Finger: erste und letzte Zelle antippen
    if (x.current.touch.current && !s.whole) { if (from) { b = { r1: Math.min(from.row, s.f.row), r2: Math.max(from.row, s.f.row), c1: Math.min(from.col, s.f.col), c2: Math.max(from.col, s.f.col) }; from = null } else from = s.a }
    const sh = sheetNow(), other = sh.id !== d.s
    if (d.pick === 'on') { if (!other) change({ on: onText([[b.r1, b.c1, b.r2, b.c2]]), from }); return true }
    change({ [d.pick]: '=' + toLocal(abs(d.pick === 'src' ? b : { ...b, r2: b.r1, c2: b.c1 }, other ? sh.name : null), lang), from })
    return true
  }
  /** Eingaben des Bedienfelds als Regel; Text: was noch fehlt */
  const readDraft = (d: Draft): { rule: CheckRule; on: Area[] } | string => {
    const { tb } = now(), s = tb.sheets.find(y => y.id === d.s), on = parseAreas(d.on, MAX_ROWS, MAX_COLS)
    if (!s) return t('Das Blatt gibt es nicht mehr.')
    if (!on?.length) return t('Es fehlt ein Bereich, für den die Regel gilt.')
    const p = cornerOf(on), rule: CheckRule = { k: d.k }
    const formula = (text: string): string | null => { try { const f = fromLocal(text.trim().replace(/^=/, ''), lang); parse(f); return f } catch { return null } }
    if (d.k === 'list' && d.fixed) {
      const was = d.id ? s.checks?.[d.id]?.list : undefined, list = d.list.split('\n').map(y => y.trim()).filter(Boolean).slice(0, MAX_ITEMS).map(y => was?.find(i => itemText(i, lang) === y) ?? itemFrom(y)).filter((y): y is Item => !!y)
      if (!list.length) return t('Es fehlen Werte für die Liste.')
      rule.list = list.filter((y, i) => list.findIndex(z => z.v === y.v) === i)
    } else if (d.k === 'list') {
      const f = formula(d.src), r = f === null ? null : { k: 'list' as const, a: f, at: keyOf(p.row, p.col) }
      if (!r || !/^\s*IF\(/.test(r.a) && !sourceOf(tb, now().vals, s, r, p)) return t('Es fehlt der Bereich, in dem die Werte stehen.')
      rule.a = r.a; rule.at = r.at
    } else if (d.k === 'formula') { const f = formula(d.a); if (!f) return t('Es fehlt eine gültige Formel.'); rule.a = f; rule.at = keyOf(p.row, p.col) }
    else if (d.k !== 'any') {
      const one = (text: string) => { const y = text.trim(); if (y[0] === '=') return formula(y); const n = parseText(y, lang); return n === null ? null : String(n) }
      const a = one(d.a), b = two(d.op) ? one(d.b) : undefined
      if (a === null || b === null) return t('Es fehlt ein gültiger Vergleichswert.')
      rule.a = a; if (b !== undefined) rule.b = b; rule.op = d.op; rule.at = keyOf(p.row, p.col)
    }
    if (d.full && d.k !== 'any') rule.full = true
    if (d.quiet && d.k === 'list') rule.quiet = true
    if (d.hint.trim()) rule.hint = d.hint.trim(); if (d.hintTitle.trim()) rule.hintTitle = d.hintTitle.trim()
    if (d.k !== 'any') { if (d.bad !== 'stop') rule.bad = d.bad; if (d.msg.trim()) rule.msg = d.msg.trim(); if (d.msgTitle.trim()) rule.msgTitle = d.msgTitle.trim() }
    else if (!rule.hint && !rule.hintTitle) return t('Es fehlt der Eingabehinweis.')
    return { rule, on }
  }
  const save = () => {
    const d = ui.current.draft, r = d && readDraft(d)
    if (!d || !r || typeof r === 'string') return
    const s = st.current.table.sheets.find(y => y.id === d.s)!, old = d.id ? s.checks?.[d.id] : undefined, less = old ? cutAreas(old.on, r.on) : []
    const id = old ? d.id! : newCheckId()
    put({ draft: null }); x.current.apply([...(less.length ? assign(d.s, joinAreas(less), null) : []), ...assign(d.s, joinAreas(r.on), id, r.rule)])
    const { tb, vals } = now(), sh = tb.sheets.find(y => y.id === d.s)!, n = r.rule.k === 'any' ? 0 : misfits(tb, vals, sh).filter(k => { const p = parseKey(k); return checkAt(sh, p.row, p.col)?.id === id }).length
    if (n) x.current.onNote(n === 1 ? t('Ein vorhandener Wert passt nicht zu dieser Regel. Unter „Daten“ kann man ihn sich anzeigen lassen.') : t('{n} vorhandene Werte passen nicht zu dieser Regel. Unter „Daten“ kann man sie sich anzeigen lassen.', { n }))
    back(d)
  }
  /** Regeln aus der Auswahl nehmen */
  const drop = (): void => { const b = boxSel(st.current.sel); x.current.apply(assign(sheetNow().id, [[b.r1, b.c1, b.r2, b.c2]], null)) }
  const dropDraft = () => { const d = ui.current.draft, on = d?.id && st.current.table.sheets.find(y => y.id === d.s)?.checks?.[d.id]?.on; put({ draft: null }); if (d && on) x.current.apply(assign(d.s, on, null)); back(d) }

  // ---------------- Durchgehen ----------------

  const show = ui.current.show
  const bad = useMemo(() => show?.k === 'bad' ? misfits(table, values, sheetNow()) : [], [show?.k, table, values, st.current.sheet]) // eslint-disable-line react-hooks/exhaustive-deps
  const rules = show?.k === 'rules' ? Object.entries(sheetNow().checks ?? {}).sort(([, a], [, b]) => cornerOf(a.on).col - cornerOf(b.on).col || cornerOf(a.on).row - cornerOf(b.on).row) : []
  const step = (by: number, k = show?.k) => {
    const sh = sheetNow(), list = k === 'bad' ? misfits(now().tb, now().vals, sh).map(y => { const p = parseKey(y); return [p.row, p.col, p.row, p.col] as Area }) : (k === show?.k ? rules : Object.entries(sh.checks ?? {}).sort(([, a], [, b]) => cornerOf(a.on).col - cornerOf(b.on).col || cornerOf(a.on).row - cornerOf(b.on).row)).map(([, r]) => r.on[0])
    const i = by ? ((show?.at ?? 0) + by + list.length) % Math.max(1, list.length) : 0
    put({ show: { k: k!, at: i } })
    const a = list[i]
    if (a) { const p = { row: a[0], col: a[1] }; x.current.set({ sel: k === 'bad' ? at(p.row, p.col) : { a: p, f: { row: Math.min(a[2], Math.max(p.row, usedOf(sh).row)), col: a[3] } } }); x.current.reveal(p)
      if (hiddenSet(sh.hidden?.row).has(p.row)) x.current.onNote(t('Die Zelle {name} liegt in einer ausgeblendeten Zeile.', { name: keyOf(p.row, p.col) })); else if (hiddenSet(sh.hidden?.col).has(p.col)) x.current.onNote(t('Die Zelle {name} liegt in einer ausgeblendeten Spalte.', { name: keyOf(p.row, p.col) })) }
  }
  const browse = (k: 'rules' | 'bad') => { x.current.commit(); ui.current.draft = null; step(0, k) }

  /** Schritte anderer: offene Angaben bleiben bei ihren Zellen */
  const follow = (ops: Op[], names: Map<string, string>, after: Table) => {
    let d = ui.current.draft
    for (const op of ops) {
      if (!d) break
      const y = d, fix = (f: (s: string) => string) => Object.fromEntries((['src', 'a', 'b'] as const).map(k => { const v = y[k]; if (v[0] !== '=') return [k, v]; try { return [k, '=' + toLocal(f(fromLocal(v.slice(1), lang)), lang)] } catch { return [k, v] } }))
      if (op.t === 'renSheet') { const to = after.sheets.find(z => z.id === op.s)?.name, from = names.get(op.s); if (to && from) d = { ...d, ...fix(f => renameInFormula(f, from, to)) } }
      if (op.t === 'ins' || op.t === 'del') {
        const n = op.t === 'ins' ? op.n : -op.n, on = op.s === d.s && parseAreas(d.on, MAX_ROWS, MAX_COLS)
        d = { ...d, ...fix(f => shiftFormula(f, names.get(op.s) ?? '', y.s === op.s, op.axis, op.at, n)), ...(on ? { on: onText(shiftAreas(on, op.axis, op.at, n, op.axis === 'row' ? MAX_ROWS : MAX_COLS)) } : {}) }
      }
    }
    if (d && !after.sheets.some(y => y.id === d!.s)) d = null
    ui.current.draft = d
    // Die Rückfrage bleibt bei ihrer Zelle. Gibt es die Zelle oder ihr Blatt nicht mehr, endet sie mit einem Hinweis auf den getippten Text: Unsichtbar offen hielte sie das Schließen auf
    let q = ui.current.ask
    for (const op of ops) {
      if (!q) break
      const p = movedPos(q.pos, op, q.s), name = 's' in op ? names.get(op.s) ?? '' : '', fit = (l: Op[]) => l.flatMap(o => transform(o, op, name) ?? [])
      q = p && { ...q, pos: p, ops: fit(q.ops), add: q.add && fit(q.add) }
    }
    if (ui.current.ask && (!q || !after.sheets.some(y => y.id === q!.s))) { x.current.onNote(t('Die Zelle wurde von jemand anderem gelöscht. Deine Eingabe war: {text}', { text: ui.current.ask.text })); q = null }
    ui.current.ask = q
  }

  /** Bereiche, um die es im Bedienfeld geht: Geltungsbereich und Quelle */
  const frames = useMemo((): { a: Area; src: boolean }[] => {
    if (!draft) return []
    const own_ = table.sheets.find(y => y.id === draft.s), on = parseAreas(draft.on, MAX_ROWS, MAX_COLS) ?? [], out: { a: Area; src: boolean }[] = []
    if (!own_) return []
    if (draft.s === sheetNow().id) out.push(...on.slice(0, 200).map(a => ({ a, src: false })))
    if (draft.k === 'list' && !draft.fixed && draft.src && on.length) try { const s = sourceOf(table, values, own_, { k: 'list', a: fromLocal(draft.src.replace(/^=/, ''), lang) }, cornerOf(on)); if (s && s.sheet.id === sheetNow().id) out.push({ a: [s.box.r1, s.box.c1, s.box.r2, s.box.c2], src: true }) } catch { /* noch nicht fertig geschrieben */ }
    return out
  }, [draft, table, values, st.current.sheet]) // eslint-disable-line react-hooks/exhaustive-deps

  const answer = (how: 'again' | 'take' | 'add' | 'no') => {
    const q = ui.current.ask!, live = st.current.table.sheets.some(y => y.id === q.s)
    put({ ask: null })
    if (live && how !== 'no') {
      const sel = at(q.pos.row, q.pos.col)
      if (how === 'again') { x.current.set({ sheet: q.s, sel }); setTimeout(() => x.current.begin(q.text, false, false)); return }
      x.current.apply(how === 'take' ? q.ops : q.add!, { sheet: q.s, sel })
    }
    setTimeout(x.current.focusGrid)
  }
  const arrow = pickable(cur) && !st.current.edit, dropping = ui.current.drop && ui.current.drop.s === sheetNow().id && ui.current.drop.key === cur?.key && pickable(cur)
  return { ui: ui.current, put, cur, items, typing, found, chosen, strict, open, close, take, add, adding, typeKey, guard, why, pasted, draft, change, aim, edit, shut, point, readDraft, save, drop, dropDraft, show, bad, rules, step, browse, follow, frames, answer, arrow, dropping, now }
}
export type Checks = ReturnType<typeof useChecks>

// ---------------- Anzeige ----------------

/** So viele Einträge zeigt die Liste; weitere erreicht die Suche */
const SHOWN = 200
const useStyles = makeStyles({
  frame: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', zIndex: 1, border: `2px dashed ${tokens.colorBrandBackground}` }, frameSrc: { border: '2px dashed #0B7A3B', backgroundColor: 'rgba(11, 122, 59, .09)' },
  tint: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', backgroundColor: 'rgba(122, 63, 184, .10)', boxShadow: 'inset 0 0 0 1px rgba(122, 63, 184, .45)' },
  bad: { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box', border: '2px solid #C4314B', borderRadius: '8px', zIndex: 1 },
  arrow: { position: 'absolute', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, border: '1px solid #8a8886', borderRadius: '5px', backgroundColor: '#fff', color: '#1b1b1b', cursor: 'pointer', boxShadow: '0 1px 4px rgba(0,0,0,.25)', ':hover': { backgroundColor: '#edebe9' } },
  arrowTouch: { borderRadius: '8px', '::before': { content: '""', position: 'absolute', inset: '-7px' } },
  hint: { position: 'absolute', zIndex: 7, width: 'max-content', maxWidth: '260px', boxSizing: 'border-box', padding: '6px 10px 7px', borderRadius: tokens.borderRadiusLarge, backgroundColor: '#FFF8DC', color: '#1b1b1b', boxShadow: '0 2px 10px rgba(0,0,0,.28)', fontSize: '12px', lineHeight: '17px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', pointerEvents: 'none' },
  drop: { position: 'fixed', zIndex: 1001, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', padding: '4px', gap: '4px', borderRadius: tokens.borderRadiusLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow28, fontSize: '13px' },
  dropMobile: { left: '8px', right: '8px', padding: '8px', borderRadius: tokens.borderRadiusXLarge, fontSize: '16px' },
  veil: { position: 'fixed', inset: 0, zIndex: 1000, backgroundColor: 'rgba(0,0,0,.28)' },
  items: { overflowY: 'auto', minHeight: 0, overscrollBehavior: 'contain' },
  item: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '30px', padding: '3px 10px', boxSizing: 'border-box', borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', overflowWrap: 'anywhere', ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  itemMobile: { minHeight: '48px' },
  itemOn: { backgroundColor: `color-mix(in srgb, ${tokens.colorBrandForeground1} 18%, transparent)` },
  tick: { marginLeft: 'auto', flexShrink: 0, display: 'flex', color: tokens.colorBrandForeground1 },
  quiet: { padding: '7px 10px', fontSize: '12px', color: tokens.colorNeutralForeground2 },
  extra: { borderTop: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: 0, paddingTop: '6px', minHeight: '34px' },
  panel: { position: 'absolute', top: '34px', right: '22px', zIndex: 20, width: 'min(360px, calc(100% - 32px))', maxHeight: 'calc(100% - 56px)', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow28, '@media (max-width: 640px)': { top: '8px', right: '8px', width: 'calc(100% - 16px)', maxHeight: 'calc(100% - 16px)' } },
  head: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 8px 4px 16px', fontWeight: 600, fontSize: '15px' },
  body: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px 16px 12px', overflowY: 'auto', minHeight: 0 },
  foot: { display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 16px 14px', borderTop: `1px solid ${tokens.colorNeutralStroke2}` },
  say: { fontSize: '12px', lineHeight: '17px', color: tokens.colorNeutralForeground2, minHeight: '17px', overflowWrap: 'anywhere' },
  sources: { maxHeight: '152px', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium, padding: '3px', fontSize: '13px' },
  n: { marginLeft: 'auto', flexShrink: 0, fontSize: '12px', color: tokens.colorNeutralForeground2, fontVariantNumeric: 'tabular-nums' },
  pair: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '8px' },
  more: { justifyContent: 'flex-start', padding: '0 4px', fontWeight: 400, alignSelf: 'flex-start' },
  slim: { position: 'absolute', left: '8px', right: '8px', top: '8px', zIndex: 20, display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 8px 8px 14px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, boxShadow: tokens.shadow28 },
  bar: { position: 'absolute', left: '50%', bottom: '22px', transform: 'translateX(-50%)', zIndex: 20, display: 'flex', alignItems: 'center', gap: '4px', width: 'max-content', maxWidth: 'calc(100% - 16px)', boxSizing: 'border-box', padding: '6px 8px 6px 14px', borderRadius: tokens.borderRadiusXLarge, backgroundColor: tokens.colorNeutralBackground1, color: tokens.colorNeutralForeground1, boxShadow: tokens.shadow28, fontSize: '13px' },
  barText: { minWidth: 0, marginRight: '4px', lineHeight: '17px' },
})

/** In einem Ausschnitt des Blatts: Bereiche des Bedienfelds, Zellen mit Regel und Werte, die nicht passen */
export function CheckLayer({ g, r0, r1, c0, c1, rect }: { g: GridControl; r0: number; r1: number; c0: number; c1: number; rect: (b: Box) => React.CSSProperties }) {
  const s = useStyles(), c = g.checks, seen = ([a, b, d, e]: Area) => a <= r1 && d >= r0 && b <= c1 && e >= c0, box = (a: Area) => rect({ r1: a[0], c1: a[1], r2: Math.min(a[2], g.nRows - 1), c2: Math.min(a[3], g.nCols - 1) })
  return <>
    {c.show?.k === 'rules' && c.rules.flatMap(([id, r]) => r.on.filter(seen).map((a, i) => <div key={id + i} className={s.tint} data-rule="" style={box(a)} />))}
    {c.bad.map(k => { const p = parseKey(k), a: Area = [p.row, p.col, p.row, p.col]; return seen(a) && <div key={k} className={s.bad} data-bad={k} style={box(a)} /> })}
    {c.frames.filter(f => seen(f.a)).map((f, i) => <div key={i} className={mergeClasses(s.frame, f.src && s.frameSrc)} style={box(f.a)} />)}
  </>
}

/** Pfeil und Eingabehinweis neben der aktiven Zelle */
export function CheckMarks({ g, free }: { g: GridControl; /** keine andere Aktion läuft */ free: boolean }) {
  const s = useStyles(), c = g.checks, { view, rw, hh, ay, ax, aw, a, geo, zoom } = g, touch = g.touch.current
  if (!c.cur || !free) return null
  const m = g.merges.at(a.row, a.col), h = geo.top((m?.r2 ?? a.row) + 1) - geo.top(a.row), size = touch ? 34 : Math.round(clamp(h - 2, 18, 24 * Math.max(1, zoom))), end = view.left + view.w - rw - 4, gap = touch ? 14 : 6
  const right = ax + aw + gap, left = ax - size - gap, x = right + size <= end ? right : touch && left >= view.left + 2 ? left : Math.min(ax + aw, end) - size - 8, level = a.row < g.fr || a.col < g.fc ? 5 : 3
  const rule = c.cur.rule, under = ay + h + 8, below = under + 96 < view.top + view.h - hh
  return <>
    {c.arrow && <button type="button" tabIndex={-1} data-list="" className={mergeClasses(s.arrow, touch && s.arrowTouch)} style={{ left: x, top: touch ? ay + (h - size) / 2 : ay + h - size - 1, width: size, height: size, zIndex: level }} title={t('Auswahlliste öffnen (Alt+↓)')} aria-label={t('Auswahlliste öffnen')} aria-expanded={!!c.dropping}
      onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); if (c.dropping) c.close(); else c.open() }}><ChevronDown16Filled /></button>}
    {(rule.hint || rule.hintTitle)
      && !c.dropping && !c.typing && !c.draft && <div className={s.hint} data-hint="" style={{ left: clamp(ax + 4, view.left + 4, Math.max(view.left + 4, end - 264)), ...(below && !touch ? { top: under } : { top: ay - 8, transform: 'translateY(-100%)', ...(ay - view.top < 70 ? { top: under + (touch ? 18 : 0), transform: 'none' } : {}) }) }}>
      {rule.hintTitle && <b style={{ display: 'block' }}>{rule.hintTitle}</b>}{rule.hint}</div>}
  </>
}

/** Liste, Bedienfeld, Leiste und Rückfrage; liegt neben dem Raster und verschiebt nichts */
export function CheckExtras({ g }: { g: GridControl }) {
  const c = g.checks
  return <>
    {c.draft && <CheckPanel g={g} />}
    {c.show && !c.draft && <CheckBar g={g} />}
    {c.ui.ask && <AskInvalid g={g} />}
  </>
}
/** Außerhalb des Rahmens, damit nichts sie abschneidet */
export function CheckDrop({ g }: { g: GridControl }) { const c = g.checks; return c.dropping ? <ListDrop key={c.cur!.key} g={g} /> : c.typing ? <ListTyping g={g} /> : null }

function Rows({ g, list, at: on, onAt, onTake, big, word }: { g: GridControl; list: Checks['found']; at: number; onAt?: (i: number) => void; onTake: (x: Item) => void; big: boolean; word: string }) {
  const s = useStyles(), root = useRef<HTMLDivElement>(null), now_ = g.vals.get(g.checks.cur?.key ?? '') ?? null
  useLayoutEffect(() => { root.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [on, word])
  return <div ref={root} className={s.items} role="listbox" aria-label={t('Auswahlliste')}>
    {list.slice(0, SHOWN).map(({ x, text }, i) => <div key={typeof x.v + x.v} role="option" aria-selected={i === on} className={mergeClasses(s.item, big && s.itemMobile, i === on && s.itemOn)} onPointerMove={e => { if (e.pointerType === 'mouse' && i !== on) onAt?.(i) }} onMouseDown={e => e.preventDefault()} onClick={() => onTake(x)}>
      <span>{text}</span>{x.v === now_ && <span className={s.tick}><Checkmark20Regular /></span>}</div>)}
    {list.length > SHOWN && <div className={s.quiet}>{t('{n} weitere Werte über die Suche', { n: list.length - SHOWN })}</div>}
    {!list.length && <div className={s.quiet}>{word ? t('Kein Wert gefunden') : t('Die Liste ist leer.')}</div>}
  </div>
}
const AddRow = ({ g, text, big }: { g: GridControl; text: string; big: boolean }) => {
  const s = useStyles(), w = text.trim(), can = useMemo(() => !!w && !!g.checks.adding(w), [w, g.table]) // eslint-disable-line react-hooks/exhaustive-deps
  return can ? <div data-add="" className={mergeClasses(s.item, s.extra, big && s.itemMobile)} onMouseDown={e => e.preventDefault()} onClick={() => g.checks.add(w)}><Add20Regular style={{ flexShrink: 0 }} /><span>{t('„{value}“ zur Liste hinzufügen', { value: w })}</span></div> : null
}
/** Wo eine Liste neben einem Feld Platz hat: darunter, sonst darüber */
const spot = (r: { left: number; top: number; bottom: number; width: number }, width: number): React.CSSProperties => {
  const w = clamp(width, 180, Math.min(420, window.innerWidth - 16)), low = window.innerHeight - r.bottom - 12, high = r.top - 12, under = low >= 260 || low >= high
  return { left: clamp(r.left, 8, window.innerWidth - w - 8), width: w, maxHeight: Math.max(120, Math.min(340, under ? low : high)), ...(under ? { top: r.bottom + 3 } : { bottom: window.innerHeight - r.top + 3 }) }
}
const cellRect = (g: GridControl) => { const r = g.grid.current!.getBoundingClientRect(), m = g.merges.at(g.a.row, g.a.col), h = g.geo.top((m?.r2 ?? g.a.row) + 1) - g.geo.top(g.a.row), top = clamp(r.top + g.hh + g.ay - g.view.top, r.top + g.hh, r.bottom - 8); return { left: r.left + g.rw + g.ax - g.view.left, top, bottom: Math.min(top + h, r.bottom), width: g.aw } }
const wide = (g: GridControl) => { const n = Math.max(0, ...g.checks.items.slice(0, SHOWN).map(x => itemText(x, lang).length)); return Math.max(g.aw + 2, n * 7.5 + 64) }

/** Mit Suchfeld, über den Pfeil oder Alt+↓ geöffnet */
function ListDrop({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), c = g.checks, root = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), [word, setWord] = useState(''), list = useMemo(() => matching(c.items, word, lang), [c.items, word])
  const had = g.vals.get(c.cur!.key) ?? null, [on, setOn] = useState(() => list.slice(0, SHOWN).findIndex(x => x.x.v === had)), [vv, setVv] = useState<number>(0)
  useEffect(() => { if (!g.touch.current) field.current?.focus({ preventScroll: true }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mobile) return
    const out = (e: PointerEvent) => { const x = e.target as HTMLElement; if (!root.current?.contains(x) && !x.closest?.('[data-list]')) c.close(false) }
    window.addEventListener('pointerdown', out, true); return () => window.removeEventListener('pointerdown', out, true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Die Bildschirmtastatur verdeckt den unteren Teil der Seite
  useEffect(() => { const v = window.visualViewport; if (!mobile || !v) return; const f = () => setVv(Math.max(0, window.innerHeight - v.height - v.offsetTop)); f(); v.addEventListener('resize', f); v.addEventListener('scroll', f); return () => { v.removeEventListener('resize', f); v.removeEventListener('scroll', f) } }, [mobile])
  const key = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) e.stopPropagation()
    const n = Math.min(list.length, SHOWN), go = (i: number) => { e.preventDefault(); if (n) setOn((i + n) % n) }
    if (e.key === 'ArrowDown' && !e.altKey) go(on + 1); else if (e.key === 'ArrowUp' && !e.altKey) go(on < 0 ? n - 1 : on - 1); else if (e.key === 'PageDown') go(Math.min(n - 1, on + 8)); else if (e.key === 'PageUp') go(Math.max(0, on - 8))
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const x = list[on]; if (x) c.take(x.x); else if (word.trim()) c.add(word.trim()); else c.close() }
    else if (e.key === 'Escape' || e.altKey && e.key.startsWith('Arrow')) { e.preventDefault(); c.close() }
  }
  return <>
    {mobile && <div className={s.veil} onClick={e => { e.stopPropagation(); c.close(false) }} />}
    <div ref={root} data-drop="" className={mergeClasses(s.drop, mobile && s.dropMobile)} style={mobile ? { bottom: vv + 8, maxHeight: vv ? `calc(100% - ${vv + 16}px)` : '62%' } : spot(cellRect(g), wide(g))} onKeyDown={key}>
      <SearchBox ref={field} size={mobile ? 'large' : 'medium'} style={{ maxWidth: 'none', flexShrink: 0 }} placeholder={t('Werte suchen')} aria-label={t('Werte suchen')} value={word} onChange={(_, d) => { setWord(d.value); setOn(d.value.trim() ? 0 : -1) }} />
      <Rows g={g} list={list} at={on} onAt={setOn} onTake={c.take} big={mobile} word={word} />
      <AddRow g={g} text={word} big={mobile} />
    </div>
  </>
}
/** Beim Schreiben in der Zelle: passende Einträge darunter */
function ListTyping({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), c = g.checks, big = g.touch.current, e = c.typing!, r = e.bar ? g.field()?.getBoundingClientRect() : null, add = <AddRow g={g} text={e.text} big={big} />
  if (!c.found.length && !c.strict && !c.adding(e.text)) return null
  return <div data-drop="" className={s.drop} style={{ ...spot(r ?? cellRect(g), r && mobile ? window.innerWidth : wide(g)), ...(mobile ? { left: 8, width: window.innerWidth - 16, maxHeight: 250 } : {}) }} onMouseDown={x => x.preventDefault()}>
    <Rows g={g} list={c.found} at={c.chosen} onTake={c.take} big={big} word={e.text} />{add}
  </div>
}

function AskInvalid({ g }: { g: GridControl }) {
  const c = g.checks, q = c.ui.ask!, sh = g.table.sheets.find(x => x.id === q.s), warn = q.rule.bad === 'warn'
  if (!sh) return null
  return <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) c.answer('no') }}>
    <DialogSurface style={dialogWidth(460)} data-invalid="" onKeyDown={e => e.stopPropagation()}>
      <DialogBody>
        <DialogTitle>{q.rule.msgTitle || (warn ? t('Wert übernehmen?') : t('Eingabe nicht übernommen'))}</DialogTitle>
        <DialogContent style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{q.rule.msg || c.why(sh, q.rule, q.pos, q.text)}</DialogContent>
        <DialogActions fluid>
          <Button onClick={() => c.answer('no')}>{t('Abbrechen')}</Button>
          {q.add && <Button icon={<Add20Regular />} onClick={() => c.answer('add')}>{t('Zur Liste hinzufügen')}</Button>}
          {warn && <Button onClick={() => c.answer('take')}>{t('Trotzdem übernehmen')}</Button>}
          <Button appearance="primary" autoFocus onClick={() => c.answer('again')}>{t('Bearbeiten')}</Button>
        </DialogActions>
      </DialogBody>
    </DialogSurface>
  </Dialog>
}

/** Regeln oder nicht passende Werte nacheinander */
function CheckBar({ g }: { g: GridControl }) {
  const s = useStyles(), c = g.checks, show = c.show!, n = show.k === 'bad' ? c.bad.length : c.rules.length, i = Math.min(show.at, Math.max(0, n - 1)), r = c.rules[i]?.[1], p = r && cornerOf(r.on)
  return <div className={s.bar} role="toolbar" data-checks={show.k} onMouseDown={e => e.preventDefault()}>
    <span className={s.barText} role="status">{show.k === 'bad' ? n === 0 ? t('Alle Werte passen zu ihren Eingaberegeln.') : t('Passt nicht zur Regel: {i} von {n}', { i: i + 1, n }) : !r ? t('Auf diesem Blatt gibt es keine Eingaberegeln.') : <><b>{onText(r.on).slice(0, 60)}</b> · {ruleName(g.table, g.values, g.sheet, r, p!)} <span style={{ whiteSpace: 'nowrap' }}>({t('{i} von {n}', { i: i + 1, n })})</span></>}</span>
    <Button appearance="subtle" icon={<ChevronUp20Regular />} disabled={n < 2} aria-label={t('table|Zurück')} title={t('table|Zurück')} onClick={() => c.step(-1)} />
    <Button appearance="subtle" icon={<ChevronDown20Regular />} disabled={n < 2} aria-label={t('table|Weiter')} title={t('table|Weiter')} onClick={() => c.step(1)} />
    {g.write && n > 0 && <Button appearance="subtle" icon={<TextBulletListSquareEdit20Regular />} aria-label={t('Regel bearbeiten')} title={t('Regel bearbeiten')} onClick={() => c.edit()} />}
    <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={() => { c.put({ show: null }); g.focusGrid() }} />
  </div>
}

/** Regel anlegen und ändern; das Raster bleibt daneben bedienbar, damit sich Bereiche dort markieren lassen */
function CheckPanel({ g }: { g: GridControl }) {
  const s = useStyles(), mobile = useIsMobile(), tone = useTones(), c = g.checks, d = c.draft!, own = g.table.sheets.find(x => x.id === d.s) ?? g.sheet, root = useRef<HTMLDivElement>(null), [find, setFind] = useState('')
  useEffect(() => { const id = window.setTimeout(() => { if (!g.touch.current) root.current?.querySelector<HTMLElement>('[data-first] input, [data-first] textarea')?.focus() }, 120); return () => window.clearTimeout(id) }, [])
  const read = c.readDraft(d), on = parseAreas(d.on, MAX_ROWS, MAX_COLS), p = on?.length ? cornerOf(on) : null
  const have = useMemo(() => on?.length ? itemsIn(own, g.values, { r1: on[0][0], c1: on[0][1], r2: on[0][2], c2: on[0][1] }, 200) : [], [d.on, g.table]) // eslint-disable-line react-hooks/exhaustive-deps
  const sources = useMemo(() => listSources(g.table, g.values, own, have, (x, b) => abs(b, x.name)).map(x => ({ ...x, text: '=' + toLocal(x.ref, lang) })), [g.table, g.values, have]) // eslint-disable-line react-hooks/exhaustive-deps
  const word = find.trim().toLowerCase(), hits = word ? sources.filter(x => (x.name + ' ' + x.ref).toLowerCase().includes(word)) : sources
  const values_ = typeof read !== 'string' && d.k === 'list' && !d.fixed && p ? itemsOf(g.table, g.values, own, read.rule, p) : null
  const range = (k: Target, label: string, first = false) => <Field label={label}>
    <Input data-first={first || undefined} value={d[k]} onChange={(_, x) => c.change({ [k]: x.value, from: null })} onFocus={() => { if (!mobile) c.change({ pick: k, from: null }) }} style={{ minWidth: 0, width: '100%', ...(d.pick === k ? { outline: `2px solid ${tokens.colorBrandStroke1}` } : {}) }}
      contentAfter={<Button size="small" appearance="transparent" icon={<SelectObject20Regular />} aria-label={t('In der Tabelle zeigen und markieren')} title={t('In der Tabelle zeigen und markieren')} onClick={() => c.aim(k)} />} /></Field>
  const calm = { onFocus: () => { if (d.pick) c.change({ pick: null }) } }
  // Am Handy macht das Bedienfeld beim Markieren Platz
  if (mobile && d.pick) return <div className={s.slim} data-panel="slim" onMouseDown={e => e.preventDefault()}>
    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d[d.pick] || '…'}</div><div className={s.say}>{d.pick === 'src' || d.pick === 'on' ? t('Erste und letzte Zelle antippen') : t('Zelle antippen')}</div></div>
    <Button appearance="primary" icon={<Checkmark20Regular />} aria-label={t('Übernehmen')} onClick={() => c.change({ pick: null })} />
  </div>
  return <div ref={root} className={s.panel} role="region" aria-label={t('Eingaberegel')} data-panel="" onMouseDown={e => e.stopPropagation()}
    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); c.shut() } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && typeof read !== 'string' && (e.target as HTMLElement).getAttribute('role') !== 'combobox') { e.preventDefault(); e.stopPropagation(); c.save() } else if (!(e.ctrlKey || e.metaKey)) e.stopPropagation() }}>
    <div className={s.head}><span>{d.k === 'list' ? t('Auswahlliste') : t('Eingaberegel')}</span><Button appearance="subtle" icon={<Dismiss20Regular />} aria-label={t('Schließen')} title={t('Schließen')} onClick={c.shut} /></div>
    <div className={s.body}>
      <Field label={t('Zulässig')}><Dropdown {...calm} style={{ minWidth: 0 }} value={kindName(d.k)} selectedOptions={[d.k]} onOptionSelect={(_, x) => c.change({ k: x.optionValue as CheckKind, pick: null, ...(x.optionValue === 'any' ? { more: true } : {}) })}>{KINDS.map(k => <Option key={k} value={k}>{kindName(k)}</Option>)}</Dropdown></Field>
      {d.k === 'list' && <>
        <TabList size="small" selectedValue={d.fixed ? 'fixed' : 'range'} onTabSelect={(_, x) => c.change({ fixed: x.value === 'fixed', pick: null, ...(x.value === 'fixed' && !d.list && have.length ? { list: have.map(i => itemText(i, lang)).join('\n') } : {}) })}><Tab value="range">{t('Aus einem Bereich')}</Tab><Tab value="fixed">{t('Feste Werte')}</Tab></TabList>
        {d.fixed ? <Field label={t('Werte, je Zeile einer')} data-first=""><Textarea {...calm} rows={6} resize="vertical" value={d.list} onChange={(_, x) => c.change({ list: x.value })} /></Field>
          : <>
            {range('src', t('Bereich mit den Werten'), true)}
            <div className={s.say} role="status">{values_ ? values_.length ? (values_.length === 1 ? t('1 Wert') : t('{n} Werte', { n: values_.length })) + ': ' + values_.slice(0, 6).map(i => itemText(i, lang)).join(', ') + (values_.length > 6 ? ' …' : '') : t('Der Bereich ist leer.') : ''}</div>
            {sources.length > 0 && <Field label={t('Vorhandene Listen')}><div>
              {sources.length > 8 && <SearchBox {...calm} size="small" style={{ maxWidth: 'none', marginBottom: 4 }} placeholder={t('Suchen')} aria-label={t('Suchen')} value={find} onChange={(_, x) => setFind(x.value)} />}
              <div className={s.sources}>{hits.map(x => <div key={x.ref} data-source={x.name} className={mergeClasses(s.item, x.text === d.src && s.itemOn)} onClick={() => c.change({ src: x.text })}><span>{x.name}</span><span className={s.n}>{x.ref.replace(/!.*/, '').replace(/'/g, '')} · {x.n}</span></div>)}{!hits.length && <div className={s.quiet}>{t('Kein Treffer')}</div>}</div></div></Field>}
          </>}
      </>}
      {d.k !== 'list' && d.k !== 'any' && d.k !== 'formula' && <>
        <Field label={t('Vergleich')}><Dropdown {...calm} style={{ minWidth: 0 }} value={opName(d.op)} selectedOptions={[d.op]} onOptionSelect={(_, x) => c.change({ op: x.optionValue as Compare })}>{COMPARES.map(o => <Option key={o} value={o}>{opName(o)}</Option>)}</Dropdown></Field>
        <div className={two(d.op) ? s.pair : undefined}>{range('a', two(d.op) ? t('table|Von') : t('Wert'), true)}{two(d.op) && range('b', t('table|Bis'))}</div>
      </>}
      {d.k === 'formula' && <Field label={t('Formel, die WAHR ergeben muss')} data-first=""><Input {...calm} value={d.a} placeholder={lang === 'de' ? '=ZÄHLENWENN(A:A;A2)=1' : '=COUNTIF(A:A,A2)=1'} onChange={(_, x) => c.change({ a: x.value })} /></Field>}
      {range('on', t('Gilt für'))}
      <Button appearance="transparent" className={s.more} icon={d.more ? <ChevronDown20Regular /> : <ChevronRight20Regular />} aria-expanded={d.more} onClick={() => c.change({ more: !d.more })}>{t('Weitere Einstellungen')}</Button>
      {d.more && <>
        {d.k !== 'any' && <div><Checkbox label={t('Leere Zellen zulassen')} checked={!d.full} onChange={(_, x) => c.change({ full: !x.checked })} /><br />
          {d.k === 'list' && <Checkbox label={t('Pfeil an der Zelle anzeigen')} checked={!d.quiet} onChange={(_, x) => c.change({ quiet: !x.checked })} />}</div>}
        <Field label={t('Eingabehinweis: Titel')}><Input {...calm} maxLength={100} value={d.hintTitle} onChange={(_, x) => c.change({ hintTitle: x.value })} /></Field>
        <Field label={t('Eingabehinweis: Text')}><Textarea {...calm} rows={2} maxLength={1000} value={d.hint} onChange={(_, x) => c.change({ hint: x.value })} /></Field>
        {d.k !== 'any' && <>
          <Field label={t('Bei anderen Werten')}><Dropdown {...calm} style={{ minWidth: 0 }} value={badName(d.bad)} selectedOptions={[d.bad]} onOptionSelect={(_, x) => c.change({ bad: x.optionValue as Draft['bad'] })}>{(['stop', 'warn', 'info', 'off'] as const).map(b => <Option key={b} value={b}>{badName(b)}</Option>)}</Dropdown></Field>
          {d.bad !== 'off' && <><Field label={t('Meldung: Titel')}><Input {...calm} maxLength={100} value={d.msgTitle} onChange={(_, x) => c.change({ msgTitle: x.value })} /></Field>
            <Field label={t('Meldung: Text')}><Textarea {...calm} rows={2} maxLength={1000} value={d.msg} onChange={(_, x) => c.change({ msg: x.value })} /></Field></>}
        </>}
      </>}
    </div>
    <div className={s.foot}>
      {d.id && <Button appearance="subtle" icon={<Delete20Regular style={{ color: tone.remove }} />} onClick={c.dropDraft}>{t('Entfernen')}</Button>}
      <Text size={200} role="status" style={{ flex: 1, minWidth: 0, color: tokens.colorNeutralForeground2 }}>{typeof read === 'string' ? read : ''}</Text>
      <Button appearance="primary" disabled={typeof read === 'string'} onClick={c.save}>{t('Anwenden')}</Button>
    </div>
  </div>
}

/** Einträge für das Menü „Eingaberegeln“ im Menüband */
export function CheckMenu({ g }: { g: GridControl }) {
  const c = g.checks, any = !!g.sheet.checks && Object.keys(g.sheet.checks).length > 0, b = g.box, mine = any && Object.values(g.sheet.checks!).some(r => r.on.some(a => a[0] <= b.r2 && a[2] >= b.r1 && a[1] <= b.c2 && a[3] >= b.c1))
  return <>
    <MenuItem icon={<TextBulletListSquareEdit20Regular />} onClick={() => c.edit(mine ? undefined : 'num')}>{t('Regel festlegen …')}</MenuItem>
    <MenuItem icon={<CheckboxChecked20Regular />} disabled={!any} onClick={() => c.browse('rules')}>{t('Zellen mit Regel zeigen')}</MenuItem>
    <MenuItem icon={<ErrorCircle20Regular />} disabled={!any} onClick={() => c.browse('bad')}>{t('Nicht passende Werte zeigen')}</MenuItem>
    <MenuItem icon={<Delete20Regular />} disabled={!mine} onClick={c.drop}>{t('Regel aus der Auswahl entfernen')}</MenuItem>
  </>
}
