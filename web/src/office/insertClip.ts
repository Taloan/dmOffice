// Kopierte oder ausgeschnittene ganze Zeilen und Spalten dazwischen einfügen, ohne vorhandene Inhalte zu überschreiben.
import { carryChecks } from './checks.ts'
import { commentOps } from './clipExtra.ts'
import { carryConds } from './conds.ts'
import { keyOf, moveFormula, parseKey, refSpans, writeRef } from './formula.ts'
import { type Box, type Clip, pasteOps } from './grid.ts'
import { hiddenSet, type Span, tidySpans } from './hide.ts'
import { unmergeOps } from './merge.ts'
// [feature:tablelinks]
import { apply, type Cell, type Content, type Link, type Op, type Style, type Table, type Url, targetOf } from './table.ts'
// [feature:tablelinks:else]
// import { apply, type Cell, type Content, type Link, type Op, type Style, type Table } from './table.ts'
// [/feature:tablelinks]

/** at: vor dieser Zeile oder Spalte. box: wo das Eingefügte danach steht. clip: zum erneuten Einfügen, null nach dem Verschieben.
 * Leere ops: Ausgeschnittenes steht schon an dieser Stelle. */
export function insertClipOps(t: Table, sheetId: string, axis: 'row' | 'col', at: number, clip: Clip): { ops: Op[]; box: Box; clip: Clip | null } | null {
  const row = axis === 'row', src = t.sheets.find(x => x.id === clip.sheet)
  if (!src || clip.whole !== axis) return null
  const b = clip.box, first = row ? b.r1 : b.c1, last = row ? b.r2 : b.c2, from = row && clip.rows ? clip.rows : Array.from({ length: last - first + 1 }, (_, i) => first + i), n = from.length
  const here = src.id === sheetId, moved = (x: number) => here && x >= at ? x + n : x
  const place = (to: number): Box => row ? { ...b, r1: to, r2: to + n - 1 } : { ...b, c1: to, c2: to + n - 1 }
  if (clip.cut && here && at >= first && at <= last + 1) return { ops: [], box: b, clip }
  const key = (line: number, i: number, j: number) => row ? keyOf(line, b.c1 + j) : keyOf(b.r1 + i, line)
  const each = (f: (line: number, i: number, j: number) => void) => clip.cells.forEach((cells, i) => cells.forEach((_, j) => f(row ? i : j, i, j)))
  // Eingefügt wird der Stand vom Kopieren; seine Formeln rücken mit der neuen Zeile genauso nach wie alle anderen
  const held = { ...src.cells }
  each((l, i, j) => { const k = key(from[l], i, j), c = clip.cells[i][j]; if (c) held[k] = c; else delete held[k] })
  const ins: Op = { t: 'ins', s: sheetId, axis, at, n }, after = apply({ ...t, sheets: t.sheets.map(x => x === src ? { ...src, cells: held } : x) }, ins)
  const now = after.sheets.find(x => x.id === src.id)!.cells, into = after.sheets.find(x => x.id === sheetId)!, box = place(at)
  const cells: (Cell | null)[][] = clip.cells.map(r => r.map(() => null))
  each((l, i, j) => { cells[i][j] = now[key(moved(from[l]), i, j)] ?? null })
  const ops: Op[] = [ins, ...unmergeOps(into, box)]
  if (clip.cut) ops.push(...pasteOps(after, into, { r1: box.r1, c1: box.c1, r2: box.r1, c2: box.c1 }, { ...clip, box: place(moved(first)), ...(here ? {} : { box: b }), cells }).ops)
  else {
    // [feature:tablelinks]
    const val: Record<string, Content> = {}, style: Record<string, Style> = {}, link: Record<string, Link | Url> = {}
    // [feature:tablelinks:else]
    // const val: Record<string, Content> = {}, style: Record<string, Style> = {}, link: Record<string, Link> = {}
    // [/feature:tablelinks]
    each((l, i, j) => {
      const c = cells[i][j], k = key(at + l, i, j), by = at + l - moved(from[l])
      if (c?.f !== undefined) val[k] = { f: moveFormula(c.f, row ? by : 0, row ? 0 : by) }; else if (c?.v !== undefined) val[k] = { v: c.v }
      if (c?.s) style[k] = c.s
      // [feature:tablelinks]
      if (targetOf(c)) link[k] = targetOf(c)!
      // [feature:tablelinks:else]
      // if (c?.l) link[k] = c.l
      // [/feature:tablelinks]
    })
    if (Object.keys(val).length) ops.push({ t: 'val', s: sheetId, c: val })
    if (Object.keys(style).length) ops.push({ t: 'style', s: sheetId, c: style })
    if (Object.keys(link).length) ops.push({ t: 'link', s: sheetId, c: link })
  }
  if (!clip.cut) ops.push(...commentOps(clip, into, box))
  // Zeilenhöhe oder Spaltenbreite und verbundene Zellen kommen mit
  const size = Object.fromEntries(from.flatMap((x, i) => { const v = (row ? src.rows : src.cols)?.[x]; return v ? [[at + i, v]] : [] }))
  if (Object.keys(size).length) ops.push({ t: row ? 'height' : 'width', s: sheetId, c: size })
  const off = hiddenSet(src.hidden?.[axis]), lines = from.flatMap((x, i): Span[] => off.has(x) ? [[at + i, at + i]] : [])
  ops.push(...tidySpans(lines).map(([a, z]): Op => ({ t: 'hide', s: sheetId, axis, at: a, n: z - a + 1, on: true })))
  if (clip.merges?.length) ops.push({ t: 'merge', s: sheetId, c: Object.fromEntries(clip.merges.map(m => [keyOf(box.r1 + m.r1, box.c1 + m.c1), [m.r2 - m.r1 + 1, m.c2 - m.c1 + 1] as [number, number]])) })
  // Auswahllisten, Eingaberegeln und bedingte Formatierungen der Ausgangszeilen
  const there = (r: number, c: number) => row ? { row: moved(from[r - at]), col: c } : { row: r, col: moved(from[c - at]) }, was = after.sheets.find(x => x.id === src.id)!
  ops.push(...carryChecks(into, box, was, there), ...carryConds(into, box, was, there))
  if (clip.cut) {
    // Bilder ziehen mit ihren Zeilen oder Spalten um
    const k = row ? 'r' : 'c', go = Object.entries(src.images ?? {}).filter(([, p]) => p[k] >= first && p[k] <= last), put = (one: boolean) => Object.fromEntries(go.map(([id, p]) => [id, one ? { [k]: at + p[k] - first } : { ...p, [k]: at + p[k] - first }]))
    if (go.length) ops.push({ t: 'image', s: sheetId, c: put(here) }, ...(here ? [] : [{ t: 'image', s: src.id, c: Object.fromEntries(go.map(([id]) => [id, null])) } as Op]))
    ops.push({ t: 'del', s: src.id, axis, at: moved(first), n })
    const to = here && first < at ? at - n : at
    return { ops: here ? [...ops, ...keepRanges(t, sheetId, axis, first, last, at, to, ops)] : ops, box: place(to), clip: null }
  }
  const whole = !here || at <= first || at > last
  return { ops, box, clip: whole && !clip.rows ? { ...clip, box: place(moved(first)), cells } : !here ? { ...clip, cells } : null }
}

/** Wandert eine Zeile aus einem Bereich an dessen Rand (A1:A3, Zeile 2 unter Zeile 3), bleibt der Bereich derselbe: Einfügen und Löschen allein ließen sie herausfallen. */
function keepRanges(t: Table, sheetId: string, axis: 'row' | 'col', first: number, last: number, at: number, to: number, ops: Op[]): Op[] {
  const row = axis === 'row', n = last - first + 1, done = ops.reduce(apply, t), name = t.sheets.find(s => s.id === sheetId)!.name, out: Op[] = []
  const line = (x: number) => { if (x >= first && x <= last) return to + x - first; const y = x > last ? x - n : x; return y >= to ? y + n : y }
  for (const s of t.sheets) {
    // [feature:tablelinks]
    const val: Record<string, Content> = {}, link: Record<string, Link | Url> = {}, cells = done.sheets.find(x => x.id === s.id)!.cells
    // [feature:tablelinks:else]
    // const val: Record<string, Content> = {}, link: Record<string, Link> = {}, cells = done.sheets.find(x => x.id === s.id)!.cells
    // [/feature:tablelinks]
    for (const [k, c] of Object.entries(s.cells)) {
      if (c.f === undefined) continue
      const p = parseKey(k), key = s.id !== sheetId ? k : row ? keyOf(line(p.row), p.col) : keyOf(p.row, line(p.col)), now = cells[key]
      if (now?.f === undefined) continue
      const old = refSpans(c.f, 'en'), spans = refSpans(now.f, 'en')
      if (old.length !== spans.length) continue
      let f = now.f
      for (let i = old.length - 1; i >= 0; i--) {
        const { a, b, sheet } = old[i].ref, r = spans[i].ref
        if (!b || !r.b || (sheet ?? s.name).toLowerCase() !== name.toLowerCase()) continue
        const [x, y] = row ? [a.row, b.row] : [a.col, b.col]
        if (x === null || y === null || x > first || y < last || at !== x && at !== y + 1) continue
        f = f.slice(0, spans[i].from) + writeRef({ ...r, a: { ...r.a, ...(row ? { row: x } : { col: x }) }, b: { ...r.b, ...(row ? { row: y } : { col: y }) } }) + f.slice(spans[i].to)
      }
      // [feature:tablelinks]
      if (f !== now.f) { val[key] = { f }; if (targetOf(now)) link[key] = targetOf(now)! }
      // [feature:tablelinks:else]
      // if (f !== now.f) { val[key] = { f }; if (now.l) link[key] = now.l }
      // [/feature:tablelinks]
    }
    if (Object.keys(val).length) out.push({ t: 'val', s: s.id, c: val })
    if (Object.keys(link).length) out.push({ t: 'link', s: s.id, c: link })
  }
  return out
}
