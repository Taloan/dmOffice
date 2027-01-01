// Eine ausgelieferte Version nimmt eine .dmtable nur an, wenn sie jede Angabe darin kennt. Ist der Ausbau für Excel ausgeschaltet, darf darum kein Schritt eine neue hineinschreiben:
// Alle Alltagstabellen werden als .dmtable bearbeitet (Zeilen, Spalten und Blätter einfügen, löschen, verschieben, zurücknehmen), danach steht darin nur, was hier genannt ist.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { it } from 'node:test'
import { pasteOps, run, usedOf } from '../src/office/grid.ts'
import { insertClipOps } from '../src/office/insertClip.ts'
import { keyOf } from '../src/office/formula.ts'
import { cellFormats, type Op, readTable, type Sheet, type Table, writeTable } from '../src/office/table.ts'
import { useTableFormat } from '../src/office/tabMode.ts'
import { exportOds, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

cellFormats.on = true; useTableFormat(() => true)

/** Angaben je Teil der Datei; „*“ beliebige Schlüssel, danach der Teil, der dort beginnt; „!“ beliebiger Inhalt */
type Shape = { [k: string]: Shape | 0 | '!' }
const keys = (s: string): Shape => Object.fromEntries(s.split(' ').map(k => [k, 0 as const]))
const nf = keys('k d cur code'), font = 'b i u st ff fs c bg bt br bb bl btc brc bbc blc'
const style: Shape = { ...keys(font + ' al va wrap rot ind fit dd du dc vp ud cs fx px'), nf }, run_ = keys('t b i u st c fs ff')
const own: Shape = { v: '!', split: '!', tab: 0, f: '!', w: '!', cs: '!', rs: '!', pl: '!', xw: '!', xh: '!', ig: '!', tip: '!' }
const remark: Shape = { ...keys('t by at id done note'), rt: run_ }
const sheet: Shape = {
  id: 0, name: 0, state: 0, cols: '!', rows: '!', freeze: keys('r c'), filter: { ...keys('r r2 c1 c2'), hide: '!' }, merges: '!', hidden: { row: '!', col: '!' }, outline: { row: '!', col: '!' }, own,
  cells: { '*': { v: 0, f: 0, x: 0, u: 0, l: '!', s: style, rt: run_ } },
  images: { '*': { ...keys('f r c x y w h alt cx'), crop: '!', ch: keys('k src title rows stack legend labels'), sa: keys('k text tone') } },
  comments: { '*': { ...remark, r: { '*': remark } } },
  checks: { '*': { ...keys('k a b op at full quiet hint hintTitle bad msg msgTitle'), list: { v: 0, nf }, on: '!' } },
  conds: { '*': { ...keys('k n op a b at not how when top pct eq dev set rev bare c neg solid stop'), pts: keys('t v c over'), s: { ...keys(font), nf }, on: '!' } },
  print: { area: '!', rows: '!', cols: '!', rowBreaks: '!', colBreaks: '!', page: '!', margins: '!', opts: '!', hf: '!', fit: 0 },
}
const table: Shape = {
  format: 0, version: 0, lang: 0, sheets: sheet, files: '!',
  names: { '*': { ...keys('f head total fix lo nm cm hi fb'), cols: '!', ts: '!', col: '!' } },
  keep: { ext: '!', cs: { '*': style }, th: '!', bf: '!', cp: '!', doc: '!', nm: '!' },
}
function foreign(x: unknown, shape: Shape | 0 | '!', at: string, out: string[]): string[] {
  if (Array.isArray(x)) { if (shape !== '!') for (const y of x) foreign(y, shape, at, out); return out }
  if (typeof x !== 'object' || !x || shape === '!') return out
  for (const [k, v] of Object.entries(x)) {
    const to = shape ? shape[k] ?? shape['*'] : undefined
    if (to === undefined) out.push(`${at}.${k}`); else foreign(v, to, `${at}.${k}`, out)
    // Seltene Angaben: nur die Buchstaben, die es ohne den Schalter gibt
    if (k === 'px' && shape === style && !/^[uhqfcjdlrae]{1,11}$/.test(String(v))) out.push(`${at}.px=${String(v)}`)
  }
  return out
}

/** Schritte je Blatt: Zeilen und Spalten an Rand, Kopf und Mitte der Daten und in jedem Diagramm, dazu verschobene Blöcke und Blätter */
function* steps(t: Table, s: Sheet): Generator<[string, Op[]]> {
  const used = usedOf(s), charts = Object.values(s.images ?? {}).flatMap(p => { const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(p.ch?.src ?? ''); return m ? [m] : [] })
  for (const axis of ['row', 'col'] as const) {
    const end = Math.max(1, used[axis]), at = new Set([0, 1, 2, end >> 1, end])
    for (const m of charts) { const ix = (c: string) => [...c].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1, a = axis === 'row' ? Number(m[2]) - 1 : ix(m[1]), b = axis === 'row' ? Number(m[4]) - 1 : ix(m[3]); for (const x of [a, a + 1, a + 2, b, b + 1]) at.add(x) }
    for (const i of at) {
      yield [`${axis} ${i} einfügen`, [{ t: 'ins', s: s.id, axis, at: i, n: 1 }]]
      yield [`${axis} ${i} löschen`, [{ t: 'del', s: s.id, axis, at: i, n: 1 }]]
      // Zeile oder Spalte ausschneiden und weiter unten einfügen
      const box = axis === 'row' ? { r1: i, r2: i, c1: 0, c2: 701 } : { r1: 0, r2: Math.min(used.row, 300), c1: i, c2: i }, cells = Array.from({ length: box.r2 - box.r1 + 1 }, (_, r) => Array.from({ length: box.c2 - box.c1 + 1 }, (_, c) => s.cells[keyOf(box.r1 + r, box.c1 + c)] ?? null))
      for (const cut of [true, false]) { const x = insertClipOps(t, s.id, axis, i + 3, { text: '', sheet: s.id, box, cells, whole: axis, ...(cut ? { cut } : {}) }); if (x) yield [`${axis} ${i} ${cut ? 'verschieben' : 'kopieren'}`, x.ops] }
    }
  }
  const b = { r1: 0, c1: 0, r2: Math.min(used.row, 5), c2: Math.min(used.col, 3) }, cells = Array.from({ length: Math.max(1, b.r2 + 1) }, (_, r) => Array.from({ length: Math.max(1, b.c2 + 1) }, (_, c) => s.cells[keyOf(r, c)] ?? null))
  yield ['Zellen verschieben', pasteOps(t, s, { r1: used.row + 3, r2: used.row + 3, c1: 0, c2: 0 }, { text: '', sheet: s.id, box: b, cells, cut: true }).ops]
  yield ['Blatt umbenennen', [{ t: 'renSheet', s: s.id, name: 'Neu & alt' }]]
  if (t.sheets.length > 1) {
    yield ['Blatt löschen', [{ t: 'delSheet', s: s.id }]]
    yield ['Blatt verschieben', [{ t: 'delSheet', s: s.id }, { t: 'addSheet', sheet: s, at: 0 }]]
  }
}

const DIR = new URL('./fixtures/tabellen-alltag/', import.meta.url)
it('eine bearbeitete .dmtable enthält nur Angaben, die eine Version ohne den Ausbau für Excel kennt', async () => {
  const names = readdirSync(DIR).filter(n => /\.(xlsx|ods)$/i.test(n)).sort(), bad = new Set<string>()
  let n = 0
  const look = (x: Table, at: string) => { const text = writeTable(x); n++; for (const k of foreign(JSON.parse(text), table, '', [])) bad.add(`${at}: ${k}`); assert.doesNotThrow(() => readTable(text, 'Sheet1', 'de'), at) }
  for (const f of names) {
    const t = readTable(writeTable((await importSheet(f, new Uint8Array(readFileSync(new URL(f, DIR))), 'de', undefined, true)).table), 'Sheet1', 'de')
    look(t, f)
    for (const s of t.sheets) for (const [what, ops] of steps(t, s)) { const r = run(t, ops); look(r.table, `${f} ${s.name}, ${what}`); look(run(r.table, r.step.back).table, `${f} ${s.name}, ${what}, zurück`) }
  }
  assert.ok(n > 3000, String(n))
  assert.deepEqual([...bad].slice(0, 20), [])
})
it('eine .ods bleibt Zeichen für Zeichen, wie die ausgelieferte Version sie schreibt', async () => {
  const cells = { A1: { v: 'rechts', s: { al: 'right', px: 'u' } }, B1: { v: 'x'.repeat(40_000) }, A2: { v: .5, s: { nf: { k: 'date' } } }, B2: { v: 3, u: 'https://example.org/' } }
  const t = readTable(JSON.stringify({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 'blatt001', name: 'T', cols: { 0: 131 }, rows: { 0: 31 }, cells }] }), 'S', 'de'), x = new TextDecoder().decode((await openZip((await exportOds(t)).data, LIMITS).read('content.xml'))!)
  assert.doesNotMatch(x, /xmlns:loext|text-align-source|cell-protect|calculation-settings/)
  assert.match(x, /style:column-width="1\.3646in"/); assert.match(x, /style:row-height="0\.3229in"/); assert.match(x, /office:date-value="1899-12-31T12:00:00"/); assert.match(x, />3<\/text:p>/); assert.match(x, />x{32767}</)
})
