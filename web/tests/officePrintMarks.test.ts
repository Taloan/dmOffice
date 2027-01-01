// [feature:officeprint]
// Druckbereich, Drucktitel und Umbrüche aus der Auswahl: Schritt, Rückgängig, Mitwandern, gemeinsames Bearbeiten, Dateien und Druck
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readOps, rebase } from '../src/office/collab.ts'
import { type Clip, pasteOps } from '../src/office/grid.ts'
import { insertClipOps } from '../src/office/insertClip.ts'
import { areaStep, breakStep, type Marked, noBreaks, type Print, readPrint, titleStep } from '../src/office/outline.ts'
import { setupOf } from '../src/office/printPlan.ts'
import { planOf } from '../src/office/printRender.ts'
import { keyOf } from '../src/office/formula.ts'
import { apply, invert, MAX_COLS, MAX_ROWS, type Op, type Table, transformAll } from '../src/office/table.ts'
import { exportOds, exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { readPrintNames } from '../src/office/xlsx/printKeep.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'

const CELLS = Object.fromEntries(Array.from({ length: 40 }, (_, r) => ['A', 'B', 'C', 'D', 'E', 'F'].map((c, i) => [`${c}${r + 1}`, { v: r * 10 + i }])).flat())
const start = (print?: Print): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'Ein Blatt', cells: CELLS, ...(print ? { print } : {}) }] })
const box = (r1: number, c1: number, r2 = r1, c2 = c1): Marked => ({ r1, c1, r2, c2 }), P = (t: Table) => t.sheets[0].print, S = (t: Table) => t.sheets[0]
const FULL: Print = { area: [[2, 1, 20, 4]], rows: [0, 1], cols: [0, 0], rowBreaks: [5, 10], colBreaks: [3] }
const line = (type: 'ins' | 'del', axis: 'row' | 'col', at: number, n: number): Op => ({ t: type, s: 's', axis, at, n })

const pages = (p: Print) => { const t = start(p), s = S(t); return planOf({ sheet: s, vals: new Map(Object.entries(CELLS).map(([k, c]) => [k, c.v])), setup: setupOf(p) }, () => 10).plan.pages }

describe('Aus der Auswahl', () => {
  it('setzen und aufheben; ist es schon so, gibt es keinen Schritt', () => {
    const t = start(), a = apply(t, areaStep(S(t), box(1, 1, 5, 3))!); assert.deepEqual(P(a), { area: [[1, 1, 5, 3]] })
    assert.equal(areaStep(S(a), box(1, 1, 5, 3)), null); assert.equal(areaStep(S(t), null), null); assert.equal(P(apply(a, areaStep(S(a), null)!)), undefined)
    const r = apply(t, titleStep(S(t), 'row', box(0, 2, 1, 4))!), c = apply(r, titleStep(S(r), 'col', box(0, 0, 9, 0))!); assert.deepEqual(P(c), { rows: [0, 1], cols: [0, 0] })
    assert.deepEqual(P(apply(c, titleStep(S(c), 'row', null)!)), { cols: [0, 0] })
  })
  it('Umbruch über und links neben der Zelle, bei ganzen Zeilen und Spalten nur in einer Richtung', () => {
    const t = start(), on = (b: Marked, w?: 'row' | 'col' | 'all') => { const o = breakStep(S(t), b, w, true); return o && P(apply(t, o)) }
    assert.deepEqual(on(box(4, 2)), { rowBreaks: [4], colBreaks: [2] }); assert.deepEqual(on(box(4, 0)), { rowBreaks: [4] }); assert.deepEqual(on(box(0, 2)), { colBreaks: [2] }); assert.equal(on(box(0, 0)), null)
    assert.deepEqual(on(box(4, 0, 6, MAX_COLS - 1), 'row'), { rowBreaks: [4] }); assert.deepEqual(on(box(0, 2, MAX_ROWS - 1, 2), 'col'), { colBreaks: [2] }); assert.equal(on(box(0, 0, MAX_ROWS - 1, MAX_COLS - 1), 'all'), null)
    const u = start(FULL); assert.deepEqual(P(apply(u, breakStep(S(u), box(5, 3), undefined, false)!)), { area: FULL.area, rows: [0, 1], cols: [0, 0], rowBreaks: [10] })
    assert.equal(breakStep(S(u), box(6, 2), undefined, false), null)
    assert.deepEqual(P(apply(u, noBreaks(S(u))!)), { area: FULL.area, rows: [0, 1], cols: [0, 0] }); assert.equal(noBreaks(S(t)), null)
  })
  it('Rückgängig stellt genau den Stand davor her', () => {
    for (const t of [start(), start(FULL)]) for (const op of [areaStep(S(t), box(1, 1, 5, 3)), titleStep(S(t), 'row', box(3, 0, 4)), titleStep(S(t), 'col', null), breakStep(S(t), box(7, 2), undefined, true), breakStep(S(t), box(5, 3), undefined, false), noBreaks(S(t))])
      if (op) { const next = apply(t, op), back = invert(t, op).reduce(apply, next); assert.deepEqual(back, t); assert.deepEqual(apply(back, op), next) }
  })
  it('gelesen wird nur Geprüftes', () => {
    const op: Op = { t: 'print', s: 's', c: { area: [[1, 1, 2, 2]], rows: [0, 1], cols: null, 'rowBreaks.7': '1', 'colBreaks.2': null } }
    assert.deepEqual(readOps(JSON.parse(JSON.stringify([op]))), [op])
    const bad = { area: [[5, 0, 1, 0], ['x']], rows: [3, 1], cols: '0', 'rowBreaks.0': '1', [`rowBreaks.${MAX_ROWS}`]: '1', [`colBreaks.${MAX_COLS}`]: '1', 'rowBreaks.1.5': '1', 'rowBreaks.4': 'x', rowBreaks: [4], __proto__: null }
    assert.deepEqual(readOps([{ t: 'print', s: 's', c: bad }]), [])
  })
  it('ein Blatt nimmt höchstens tausend Umbrüche je Richtung; die vorhandenen bleiben', () => {
    const t = start({ rowBreaks: Array.from({ length: 1000 }, (_, i) => i + 10) }), next = apply(t, breakStep(S(t), box(5, 2), undefined, true)!)
    assert.deepEqual(P(next)?.rowBreaks, P(t)?.rowBreaks); assert.deepEqual(P(next)?.colBreaks, [2]); assert.deepEqual(readPrint(P(next)), P(next))
  })
})

describe('Zeilen und Spalten', () => {
  it('einfügen und löschen: alles wandert mit', () => {
    const t = start(FULL)
    assert.deepEqual(P(apply(t, line('ins', 'row', 1, 3))), { ...FULL, area: [[5, 1, 23, 4]], rows: [0, 4], rowBreaks: [8, 13] })
    assert.deepEqual(P(apply(t, line('del', 'row', 4, 2))), { ...FULL, area: [[2, 1, 18, 4]], rowBreaks: [8] })
    assert.deepEqual(P(apply(t, line('ins', 'col', 0, 1))), { ...FULL, area: [[2, 2, 20, 5]], cols: [1, 1], colBreaks: [4] })
  })
  it('ganze Spalten bleiben ganz, auch wenn Zeilen dazukommen oder wegfallen', () => {
    const p: Print = { area: [[0, 1, MAX_ROWS - 1, 3]] }, t = start(p)
    assert.deepEqual(P(apply(t, line('ins', 'row', 4, 2))), p); assert.deepEqual(P(apply(t, line('del', 'row', 4, 2))), p)
    assert.deepEqual(P(apply(t, line('ins', 'col', 0, 2))), { area: [[0, 3, MAX_ROWS - 1, 5]] })
  })
  it('ein Bereich bis zum Blattende reicht auch nach dem Löschen bis dorthin', () => {
    const p: Print = { area: [[4, 0, MAX_ROWS - 1, 3]] }, t = start(p), next = apply(t, line('del', 'row', 9, 1)); assert.deepEqual(P(next), p)
    assert.deepEqual(P(invert(t, line('del', 'row', 9, 1)).reduce(apply, next)), p); assert.equal(pages(P(next)!).length, 1)
    assert.deepEqual(P(apply(start({ area: [[4, 2, 9, MAX_COLS - 1]] }), line('del', 'col', 0, 1))), { area: [[4, 1, 9, MAX_COLS - 1]] })
    assert.equal(P(apply(t, line('del', 'row', 4, MAX_ROWS - 4))), undefined)
    // Was beim Einfügen am Blattende anstößt, steht nach dem Rückgängig wieder genau dort
    for (const end of [1, 2, 3]) for (const op of [line('ins', 'row', 6, 2), line('del', 'row', 6, 2), line('ins', 'row', MAX_ROWS - 3, 2), line('del', 'row', MAX_ROWS - 3, 2)]) { const x = start({ area: [[4, 0, MAX_ROWS - end, 3]], rowBreaks: [MAX_ROWS - 1] }); assert.deepEqual(P(invert(x, op).reduce(apply, apply(x, op))), P(x), JSON.stringify([end, op])) }
  })
  it('gelöschte Zeilen und Spalten zurückholen bringt alles zurück', () => {
    const t = start(FULL), check = () => { for (const op of [line('del', 'row', 0, 6), line('del', 'row', 2, 19), line('del', 'col', 0, 4), line('ins', 'row', 3, 2)]) assert.deepEqual(P(invert(t, op).reduce(apply, apply(t, op))), FULL) }
    check()
  })
  const clip = (b: Marked, whole?: 'row' | 'col'): Clip => ({ text: '', sheet: 's', box: b, cut: true, ...(whole ? { whole } : {}), cells: Array.from({ length: b.r2 - b.r1 + 1 }, (_, i) => Array.from({ length: b.c2 - b.c1 + 1 }, (_, j) => (CELLS as Record<string, { v: number }>)[keyOf(b.r1 + i, b.c1 + j)] ?? null)) })
  it('ausschneiden und einfügen: Der Druckbereich zieht mit, wenn er ganz darin liegt; Umbrüche bleiben stehen', () => {
    const t = start({ area: [[1, 1, 3, 2]], rows: [0, 0], rowBreaks: [2] }), go = (b: Marked, to: Marked, whole?: 'row' | 'col') => { const { ops } = pasteOps(t, S(t), to, clip(b, whole)), next = ops.reduce(apply, t); let x = next; const undo: Op[][] = []; let y = t; for (const o of ops) { undo.unshift(invert(y, o)); y = apply(y, o) } x = undo.flat().reduce(apply, x); assert.deepEqual(P(x), P(t)); return P(next) }
    assert.deepEqual(go(box(1, 1, 3, 2), box(30, 4)), { area: [[30, 4, 32, 5]], rows: [0, 0], rowBreaks: [2] })
    assert.deepEqual(go(box(1, 1, 2, 2), box(30, 4)), P(t))
    assert.deepEqual(go(box(0, 0, 3, 5), box(30, 0), 'row'), { area: [[31, 1, 33, 2]], rows: [30, 30], rowBreaks: [2] })
  })
  it('ganze Spalten und Zeilen versetzt eingefügt: Bereich und Titel bleiben auf dem Blatt, die Gegenseite hat denselben Stand', () => {
    const go = (print: Print, b: Marked, to: Marked, whole: 'row' | 'col') => { const t = start(print), { ops } = pasteOps(t, S(t), to, clip(b, whole)), sent = readOps(JSON.parse(JSON.stringify(ops))); assert.deepEqual(sent, ops); const next = ops.reduce(apply, t); assert.deepEqual(readPrint(P(next)), P(next)); return P(next) }
    assert.deepEqual(go({ area: [[0, 1, MAX_ROWS - 1, 1]] }, box(0, 1, 39, 1), box(5, 3), 'col'), { area: [[0, 3, MAX_ROWS - 1, 3]] })
    assert.deepEqual(go({ area: [[1, 0, 2, MAX_COLS - 1]], rows: [1, 1] }, box(1, 0, 2, 5), box(19, 2), 'row'), { area: [[19, 0, 20, MAX_COLS - 1]], rows: [19, 19] })
    assert.deepEqual(go({ area: [[2, 1, MAX_ROWS - 3, 1]], cols: [1, 1] }, box(0, 1, 39, 1), box(5, 3), 'col'), { area: [[7, 3, MAX_ROWS - 1, 3]], cols: [3, 3] })
    assert.deepEqual(go({ area: [[1, 4, 1, MAX_COLS - 2]] }, box(1, 0, 1, 5), box(8, 3), 'row'), { area: [[8, 7, 8, MAX_COLS - 1]] })
    // Zieht ein Bereich über den Rand hinaus, fällt er weg, die übrigen bleiben
    assert.deepEqual(go({ area: [[MAX_ROWS - 2, 1, MAX_ROWS - 1, 1], [0, 0, 1, 0]] }, box(0, 1, 39, 1), box(5, 3), 'col'), { area: [[0, 0, 1, 0]] })
  })
  it('ausgeschnittene Zeilen an anderer Stelle einfügen', () => {
    const t = start({ area: [[1, 1, 3, 2]] }), r = insertClipOps(t, 's', 'row', 10, clip(box(1, 0, 3, 5), 'row'))!
    assert.deepEqual(P(r.ops.reduce(apply, t)), { area: [[7, 1, 9, 2]] })
  })
  it('sortieren ändert nichts daran, wie in Excel', () => {
    const t = start(FULL); assert.deepEqual(P(apply(t, { t: 'sort', s: 's', r: 2, c1: 0, c2: 5, from: [3, 2, 1, 0] } as Op)), FULL)
  })
})

describe('Gemeinsam bearbeiten', () => {
  const T = start(FULL), steps = [areaStep(S(T), box(3, 1, 8, 3))!, areaStep(S(T), null)!, titleStep(S(T), 'row', box(2, 0, 3))!, titleStep(S(T), 'col', box(0, 1, 9, 2))!, breakStep(S(T), box(7, 2), undefined, true)!, breakStep(S(T), box(5, 3), undefined, false)!, noBreaks(S(T))!]
  const lines = (['row', 'col'] as const).flatMap(a => [0, 1, 2, 3, 5, 7].flatMap(at => [line('ins', a, at, 1), line('ins', a, at, 3), line('del', a, at, 1), line('del', a, at, 4), line('del', a, at, 9)]))
  it('jemand fügt gleichzeitig Zeilen oder Spalten ein oder löscht sie: beide haben denselben Stand', () => {
    for (const p of steps) for (const x of lines) {
      const a = transformAll(x, p, 'Ein Blatt').reduce(apply, apply(T, p)), b = transformAll(p, x, 'Ein Blatt').reduce(apply, apply(T, x))
      assert.deepEqual(P(a), P(b), JSON.stringify([p, x]))
    }
  })
  it('Druckbereich hier, Umbruch dort, ein anderer Umbruch daneben: alles gilt', () => {
    const t = start(), a = areaStep(S(t), box(0, 0, 9, 3))!, b = [breakStep(S(t), box(4, 0), undefined, true)!, titleStep(S(t), 'row', box(0, 0))!], mine = breakStep(S(t), box(6, 0), undefined, true)!
    const r = [a, ...rebase(t, [b, [mine]], a).groups.flat()].reduce(apply, t)
    assert.deepEqual(P(r), { area: [[0, 0, 9, 3]], rowBreaks: [4, 6], rows: [0, 0] })
  })
})

describe('Dateien und Druck', () => {
  const all: Print = { area: [[0, 1, MAX_ROWS - 1, 3], [2, 0, 4, 5]], rows: [0, 1], cols: [0, 0], rowBreaks: [5, 10], colBreaks: [3] }
  it('Excel-Datei; ganze Spalten und Zeilen als Druckbereich', async () => {
    const out = (await exportXlsx(start(all))).data, book = new TextDecoder().decode((await openZip(out, LIMITS).read('xl/workbook.xml'))!), back = await importSheet('a.xlsx', out, 'de', LIMITS, true)
    assert.match(book, /Print_Area" localSheetId="0">'Ein Blatt'!\$B:\$D,'Ein Blatt'!\$A\$3:\$F\$5</); assert.match(book, /Print_Titles" localSheetId="0">'Ein Blatt'!\$A:\$A,'Ein Blatt'!\$1:\$2</)
    assert.deepEqual(P(back.table), all); assert.deepEqual(back.notes, [])
    const rows: Print = { area: [[2, 0, 4, MAX_COLS - 1]] }, again = await importSheet('a.xlsx', (await exportXlsx(start(rows))).data, 'de', LIMITS, true); assert.deepEqual(P(again.table), rows)
  })
  it('Excel-Bereiche über unser Blatt hinaus enden an dessen Rand', async () => {
    const R = MAX_ROWS - 1, C = MAX_COLS - 1, q = "'Ein Blatt'!"
    for (const [name, want] of [['$A:$XFD', [0, 0, R, C]], ['$C:$XFD', [0, 2, R, C]], ['$5:$1048576', [4, 0, R, C]], ['$B$1:$D$1048576', [0, 1, R, 3]], ['$A$1:$XFD$20', [0, 0, 19, C]], ['$A$1:$XFD$1048576', [0, 0, R, C]], ['$B:$D', [0, 1, R, 3]], ['$A$1:$B$5', [0, 0, 4, 1]]] as const) assert.deepEqual(readPrintNames(q + name, undefined), { ok: true, area: [want] }, name)
    assert.deepEqual(readPrintNames(undefined, `${q}$A:$XFD,${q}$1:$1048576`), { ok: true, cols: [0, C], rows: [0, R] })
    assert.deepEqual(readPrintNames(`${q}$XFA:$XFD,${q}$A$1:$B$5`, `${q}$200000:$200001`), { ok: false, area: [[0, 0, 4, 1]] })
    const zip = openZip((await exportXlsx(start({ area: [[0, 0, 1, 1]] }))).data, LIMITS), files: [string, string][] = []
    for (const n of zip.names) files.push([n, new TextDecoder().decode((await zip.read(n))!).replace("$A$1:$B$2</definedName>", '$C:$XFD</definedName>')])
    const back = await importSheet('a.xlsx', await makeZip(files), 'de', LIMITS, true); assert.deepEqual(P(back.table), { area: [[0, 2, R, C]] }); assert.deepEqual(back.notes, [])
  })
  it('Umbrüche teilen die Seiten, Titel stehen auf den folgenden', () => {
    const l = pages({ area: [[0, 0, 19, 5]], rows: [0, 0], cols: [0, 0], rowBreaks: [5], colBreaks: [3] })
    assert.deepEqual(l.map(x => [x.r, x.c]), [[[0, 4], [0, 2]], [[5, 19], [0, 2]], [[0, 4], [3, 5]], [[5, 19], [3, 5]]])
    assert.deepEqual(l[3].titleRows, [0, 0]); assert.deepEqual(l[3].titleCols, [0, 0]); assert.equal(l[0].titleRows, undefined)
  })
  it('ein Druckbereich aus ganzen Spalten endet mit dem Inhalt', () => { const l = pages({ area: [[0, 1, MAX_ROWS - 1, 2]] }); assert.equal(l.at(-1)!.r[1], 39); assert.deepEqual(l[0].c, [1, 2]) })
  it('Titel, die eine ganze Seite füllen, fallen im Druck weg', () => { const p: Print = { page: { paperSize: '9', scale: '400' } }; assert.deepEqual(pages({ ...p, rows: [0, 30] }), pages(p)) })
})
// [/feature:officeprint]
