// [feature:cellformat]
// Zellen formatieren: Datenmodell, Eingabe, gemeinsame Eigenschaften, Schritte, Codes in der eigenen Sprache.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CATEGORIES, categoryOf, clickEdge, codeOf, commonEdges, commonStyle, CUSTOM_CODES, dateCodes, edgeAt, type EdgeMap, follow, formatOf, formatOps, FRACTION_CODES, localCode, mergeState, MIXED, neutralCode, type NumberSettings, openOf, pickCategory, presetEdges, readCustom, readHex, readNumber, settingsOf, TIME_CODES } from '../src/office/cellFormat.ts'
import { afterSort } from '../src/office/layout.ts'
import { cellFormats, editText, formatColor, isClock, isDay, isPct, type Op, readFormat, readInput, readStyle, show, type Sheet, type Style, type Table } from '../src/office/table.ts'
import { borderOps, edgeOps, keysOf, run, typeOps } from '../src/office/grid.ts'
import { isCode } from '../src/office/numberCode.ts'
import { fillOps, fillTarget } from '../src/office/fill.ts'
import { compute } from '../src/office/compute.ts'
import { defaultSetup } from '../src/office/printPlan.ts'
import { buildPages } from '../src/office/printRender.ts'
import { tidySheet, calcSpec } from '../src/office/doc/calc.ts'

const table = (cells: Record<string, Style | undefined>, more: Partial<Sheet> = {}): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'Tabelle1', cells: Object.fromEntries(Object.entries(cells).map(([k, s]) => [k, { v: 1, ...(s ? { s } : {}) }])), ...more }] } as Table)
const code = (c: string) => ({ k: 'code' as const, code: c })
const box = { r1: 0, c1: 0, r2: 1, c2: 1 }

test('Einlesen: gültige Angaben bleiben, ungültige fallen weg', () => {
  const ok = { bt: 6, btc: '#FF0000', dd: 4, du: 13, dc: '#00aa00', al: 'justify', vp: 'sup', ud: true, u: true, nf: code('hh:mm') }
  assert.deepEqual(readStyle(ok, false), ok)
  for (const bad of [{ bt: 0 }, { bt: 14 }, { bt: 1.5 }, { bt: '2' }, { btc: 'red' }, { btc: '#fff' }, { dc: 'url(x)' }, { al: 'fill' }, { vp: 'super' }, { ud: 1 }, { nf: code('Unsinn') }, { nf: { k: 'code' } }, { nf: { k: 'code', code: 5 } }, { nf: code('0'.repeat(256)) }]) assert.deepEqual(readStyle(bad, false) ?? {}, {}, JSON.stringify(bad))
  assert.deepEqual(readFormat({ k: 'code', code: '0', d: 3, x: 1 }), code('0')); assert.deepEqual(readFormat({ k: 'num', d: 2 }), { k: 'num', d: 2 })
  const s = tidySheet({ id: 's', name: 'x', cells: { A1: { v: 1, s: { bt: 5, btc: 'x', nf: code('?'), dd: 99 } as unknown as Style }, A2: { v: 1, s: { nf: code('[a') } as Style } } })
  assert.deepEqual(s.cells.A1.s, { bt: 5, nf: code('?') }); assert.equal(s.cells.A2.s, undefined)
})
test('Anzeige und Farbe', () => {
  assert.equal(show(0.5, code('hh:mm'), 'de'), '12:00'); assert.equal(show(true, code('0'), 'de'), 'WAHR'); assert.equal(show('x', code('0'), 'de'), 'x'); assert.equal(show(null, code('0'), 'de'), '')
  assert.equal(formatColor(-1, code('0;[Red]-0')), '#FF0000'); assert.equal(formatColor(1, code('0;[Red]-0')), undefined); assert.equal(formatColor(-1, { k: 'num' }), undefined)
  assert.deepEqual([isDay(code('mmm yy')), isClock(code('mmm yy')), isClock(code('[h]:mm')), isPct(code('0.0%')), isDay({ k: 'date' })], [true, false, true, true, true])
})
test('Uhrzeit eintippen und bearbeiten', () => {
  assert.equal(readInput('14:30', 'de').v, '14:30') // ohne den Schalter wie bisher Text
  cellFormats.on = true
  try {
    assert.deepEqual(readInput('14:30', 'de'), { v: 0.6041666666666666, nf: code('hh:mm') })
    assert.deepEqual(readInput('2:30 pm', 'en').nf, code('h:mm AM/PM')); assert.deepEqual(readInput('36:15', 'de'), { v: 1.5104166666666667, nf: code('[h]:mm') })
    assert.deepEqual(readInput('15.12.2026 14:30', 'de'), { v: 46371 + 0.6041666666666666, nf: code('dd/mm/yyyy hh:mm') })
    for (const x of ['14:75', '25:00 pm', '1:2:3', '15.12.2026 26:00', 'um 14:30']) assert.equal(readInput(x, 'de').v, x)
    const back = (v: number, c: string, lang: 'de' | 'en' = 'de') => { const x = editText(v, code(c), lang); assert.ok(Math.abs((readInput(x, lang, false, true).v as number) - v) < 1e-9, x); return x }
    assert.equal(back(0.6041666666666666, 'hh:mm'), '14:30'); assert.equal(back(1.5, '[h]:mm'), '36:00'); assert.equal(back(46371.5, 'dd/mm/yyyy hh:mm'), '15.12.2026 12:00'); assert.equal(back(46371, 'mmm yy'), '15.12.2026'); assert.equal(back(46371.25, 'dd/mm/yyyy', 'en'), '15/12/2026 06:00'); assert.equal(back(0.5 + 12.5 / 86400, 'mm:ss.0'), '12:00:12,500')
    assert.equal(editText(0.125, code('0.0%'), 'de'), '12,5%'); assert.equal(editText('14:30', undefined, 'de'), "'14:30")
    assert.equal(editText(46371.5, { k: 'date' }, 'de'), '15.12.2026 12:00')
  } finally { cellFormats.on = false }
  const t = table({ A1: { nf: code('hh:mm') } }), r = run(t, typeOps(t.sheets[0], { A1: '8:15' }, 'de')).table.sheets[0].cells.A1
  assert.equal(r.v, 0.34375); assert.deepEqual(r.s, { nf: code('hh:mm') })
})
test('Ausfüllen: Datumscode als Tage', () => {
  const t = table({}); t.sheets[0].cells.A1 = { v: 46371, s: { nf: code('d\\. mmm') } }
  const r = run(t, fillOps(t.sheets[0], { r1: 0, c1: 0, r2: 0, c2: 0 }, fillTarget({ r1: 0, c1: 0, r2: 0, c2: 0 }, 2, 0)!)).table.sheets[0].cells
  assert.deepEqual([r.A2?.v, r.A3?.v], [46372, 46373])
})
test('Kategorien und Einstellungen hin und zurück', () => {
  const all: NumberSettings[] = [{ cat: 'general' }, { cat: 'text' }, { cat: 'num', d: 3, group: true, red: false }, { cat: 'num', d: 0, group: false, red: false }, { cat: 'num', d: 2, group: false, red: true }, { cat: 'num', d: 1, group: true, red: true }, { cat: 'cur', cur: 'EUR', d: 2, red: false }, { cat: 'cur', cur: 'EUR', d: 0, red: true }, { cat: 'cur', cur: 'USD', d: 2, red: true }, { cat: 'pct', d: 1, red: false }, { cat: 'pct', d: 0, red: true }, { cat: 'sci', d: 2 }, { cat: 'date' }, ...['de', 'en'].flatMap(l => dateCodes(l as 'de').slice(1).map(c => ({ cat: 'date' as const, code: c }))), ...TIME_CODES.map(c => ({ cat: 'time' as const, code: c })), ...FRACTION_CODES.map(c => ({ cat: 'frac' as const, code: c })), { cat: 'custom', code: '0.00" kg"' }]
  for (const x of all) { const nf = formatOf(x); if (nf?.k === 'code') assert.ok(isCode(nf.code), nf.code); assert.deepEqual(settingsOf(nf), x, JSON.stringify(x)) }
  assert.deepEqual(settingsOf(code('#,##0.00\\ [$€-407];[Red]\\-#,##0.00\\ [$€-407]')), { cat: 'cur', cur: 'EUR', d: 2, red: true })
  assert.deepEqual([undefined, { k: 'date' as const }, code('hh:mm'), code('# ?/?'), code('0E+00'), code('0" x"'), code('dd/mm/yyyy;@')].map(x => categoryOf(x)), ['general', 'date', 'time', 'frac', 'sci', 'custom', 'date'])
  assert.deepEqual([undefined, { k: 'date' as const }, { k: 'text' as const }, { k: 'num' as const, d: 1 }].map(x => codeOf(x)), ['General', 'dd/mm/yyyy', '@', '#,##0.0'])
})
test('Codes auf Deutsch ein- und ausgeben', () => {
  const list: [string, string][] = [
    ['General', 'Standard'], ['#,##0.00', '#.##0,00'], ['dd/mm/yyyy', 'TT.MM.JJJJ'], ['dd/mm/yyyy hh:mm', 'TT.MM.JJJJ hh:mm'], ['d\\. mmmm yyyy', 'T. MMMM JJJJ'], ['ddd, dd/mm/yy', 'TTT, TT.MM.JJ'], ['yyyy-mm-dd', 'JJJJ-MM-TT'], ['hh:mm:ss', 'hh:mm:ss'], ['mm:ss.0', 'mm:ss,0'], ['[h]:mm', '[h]:mm'], ['h:mm AM/PM', 'h:mm AM/PM'],
    ['0.00;[Red]-0.00', '0,00;[Rot]-0,00'], ['[Color 5]0', '[Farbe 5]0'], ['[>=1.5]0.0;0', '[>=1,5]0,0;0'], ['0.00E+00', '0,00E+00'], ['# ?/?', '# ?/?'], ['0.0,,"Mio."', '0,0.."Mio."'], ['0.00" M.d,y"', '0,00" M.d,y"'], ['#,##0.00 [$€-407]', '#.##0,00 [$€-407]'], ['0;-0;;@', '0;-0;;@'], ['General" T"', 'Standard" T"'], ['[$-407]dddd', '[$-407]TTTT'], ['0\\.0', '0\\.0'],
  ]
  for (const [n, de] of list) { assert.equal(localCode(n, 'de'), de); assert.equal(neutralCode(de, 'de'), n); assert.equal(localCode(n, 'en'), n); assert.equal(neutralCode(n, 'en'), n) }
  for (const c of [...dateCodes('de').slice(1), ...TIME_CODES, ...FRACTION_CODES]) assert.equal(neutralCode(localCode(c, 'de'), 'de'), c)
  assert.deepEqual(readCustom('Standard', 'de'), {}); assert.deepEqual(readCustom('#.##0,00', 'de'), { nf: { k: 'num', d: 2 } }); assert.deepEqual(readCustom('TT.MM.JJJJ', 'de'), { nf: code('dd/mm/yyyy') }); assert.equal(readCustom('Unsinn"', 'de'), null); assert.equal(readCustom('', 'de'), null)
})
test('Eingaben, wie sie gemeint sind', () => {
  const reads = (l: [string, string, string, number, string][]) => { for (const [lang, text, want, v, out] of l) { const nf = readCustom(text, lang as 'de')?.nf; assert.deepEqual(nf, code(want), text); assert.equal(show(v, nf, lang as 'de'), out, text); assert.equal(neutralCode(localCode(want, lang as 'de'), lang as 'de').replace(/\\([ °C])/g, '$1'), want.replace(/\\([ °C])/g, '$1'), text) } }
  const D = 46371.604166667
  reads([
    ['de', '0:00', '0\\:00', 830, '8:30'], ['en', '0:00', '0\\:00', 830, '8:30'], ['de', '0,00e+00', '0.00E+00', 12345, '1,23E+04'], ['de', '0,0"%"', '0.0"%"', 19, '19,0%'], ['de', 'KW 0', 'KW 0', 23, 'KW 23'], ['de', '0 l', '0 l', 23, '23 l'], ['de', '0 °C', '0 °C', 23, '23 °C'],
    ['de', 'MM-TT-JJ', 'mm\\-dd\\-yy', D, '12-15-26'], ['de', 'T-MMM-JJ', 'd\\-mmm\\-yy', D, '15-Dez-26'], ['de', 'T-MMM', 'd\\-mmm', D, '15-Dez'], ['de', 'MMM-JJ', 'mmm\\-yy', D, 'Dez-26'], ['de', 'M.T.JJ h:mm', 'm/d/yy\\ h:mm', D, '12.15.26 14:30'],
    ['en', 'mm-dd-yy', 'mm\\-dd\\-yy', D, '12-15-26'], ['en', 'm/d/yy h:mm', 'm/d/yy\\ h:mm', D, '12/15/26 14:30'],
  ])
  for (const x of ['hh:mm Uhr', '0/0/0', '[h]:[mm]', '/', '0 kg', '0 T', '[Rot][Blau]0']) assert.equal(readCustom(x, 'de'), null, x)
  // Punkte im Datum bleiben Punkte, eingebaute Formen erscheinen so, wie sie anzeigen
  assert.deepEqual(['dd.mm.yyyy', 'dd.mm.yyyy hh:mm', 'h.mm', 'd-mmm', '0\\ \\°\\C', '0 T', '0\\:00'].map(c => localCode(c, 'de')), ['TT.MM.JJJJ', 'TT.MM.JJJJ hh:mm', 'h.mm', 'TT. MMM', '0 °C', '0 \\T', '0:00'])
  assert.equal(show(D, readCustom(localCode('dd.mm.yyyy', 'de') + ' hh:mm', 'de')!.nf, 'de'), '15.12.2026 14:30')
})
test('Prozent mit negativen Zahlen rot: dieselbe Schreibweise wie ohne', () => {
  for (const lang of ['de', 'en'] as const) for (const d of [0, 2]) { const plain = formatOf({ cat: 'pct', d }, lang), red = formatOf({ cat: 'pct', d, red: true }, lang); for (const v of [12.5, 0.256, -3]) assert.equal(show(v, red, lang).replace(/\u00a0/g, ' '), show(v, plain, lang).replace(/\u00a0/g, ' ')); assert.deepEqual(settingsOf(red), { cat: 'pct', d, red: true }); assert.equal(formatColor(-1, red), '#FF0000') }
  assert.deepEqual(settingsOf(code('0.0%;[Red]\\-0.0%')), { cat: 'pct', d: 1, red: true })
})
test('Ausgefilterte Zeilen bekommen keine Linien', () => {
  const t = table({ A2: { bb: 1 }, A3: { bt: 2, bb: 2 } }), b = { r1: 1, c1: 0, r2: 3, c2: 0 }, keys = ['A2', 'A4']
  assert.deepEqual(commonEdges(t.sheets[0], b, keys).h, { n: 1 })
  const c = run(t, formatOps(t.sheets[0], b, keys, { style: { bg: '#0000FF' }, edges: { top: { n: 3 }, right: { n: 3 }, bottom: { n: 3 }, left: { n: 3 }, h: { n: 4 }, dd: { n: 1 } } }).ops).table.sheets[0].cells
  assert.deepEqual(c.A3.s, { bt: 2, bb: 2 }); assert.deepEqual(c.A2.s, { bg: '#0000FF', bt: 3, bl: 3, br: 3, dd: 1 }); assert.deepEqual(c.A4.s, { bg: '#0000FF', bt: 4, bl: 3, br: 3, bb: 3, dd: 1 })
})
test('Ganze Spalten und Zeilen haben am offenen Ende keine Kante', () => {
  const t = table({ A1: { bb: 1 }, A100: { bb: 1 } }), b = { r1: 0, c1: 0, r2: 99, c2: 0 }, go = (edges: object, open = openOf('col')) => run(t, formatOps(t.sheets[0], b, keysOf(b), { edges }, open).ops).table.sheets[0].cells
  assert.ok(!('bottom' in commonEdges(t.sheets[0], b, keysOf(b), openOf('col')))); assert.deepEqual(Object.keys(openOf('all')), ['bottom', 'right']); assert.deepEqual(openOf(undefined), {})
  let c = go({ top: { n: 1 }, bottom: { n: 3 }, left: { n: 1 } }); assert.deepEqual(c.A100.s, { bb: 1, bl: 1 })
  c = go({ h: null }); assert.equal(c.A100?.s, undefined); assert.equal(c.A1.s, undefined)
})
test('Sortieren lässt Linie und Farbe zusammen', () => {
  const t = table({ A1: { bb: 1, bbc: '#FF0000', b: true }, A2: undefined, A3: undefined }), sort = { t: 'sort' as const, s: 's', r: 0, c1: 0, c2: 0, from: [1, 2, 0] }, c = run(t, [sort]).table.sheets[0].cells
  assert.deepEqual(c.A1.s, { bb: 1, bbc: '#FF0000' }); assert.deepEqual(c.A3.s, { b: true })
  assert.deepEqual((afterSort({ t: 'style', s: 's', c: { A1: { bb: 4, bbc: '#FF0000', i: true } } }, sort, 'Tabelle1') as { c: unknown }).c, { A1: { bb: 4, bbc: '#FF0000' }, A3: { i: true } })
})
test('Dokument: bis zu 20 Nachkommastellen', () => {
  const s = (nf: object) => tidySheet({ id: 's', name: 'x', cells: { A1: { v: 1, s: { nf } as Style } } }).cells.A1.s
  assert.deepEqual(s({ k: 'num', d: 20 }), { nf: { k: 'num', d: 20 } }); assert.equal(s({ k: 'num', d: 21 }), undefined)
})
test('Gemeinsame und gemischte Eigenschaften', () => {
  const s = table({ A1: { b: true, fs: 12, nf: { k: 'num', d: 2 } }, A2: { b: true, fs: 14, nf: { k: 'num', d: 2 } } }).sheets[0]
  let c = commonStyle(s, ['A1', 'A2']); assert.deepEqual(c.s, { b: true, nf: { k: 'num', d: 2 } }); assert.deepEqual([...c.mixed], ['fs'])
  c = commonStyle(s, ['A1', 'A2', 'A3']); assert.deepEqual(c.s, {}); assert.deepEqual([...c.mixed].sort(), ['b', 'fs', 'nf'])
  assert.deepEqual(commonStyle(s, ['C1', 'C2']), { s: {}, mixed: new Set() })
  const m = table({ A1: { b: true } }, { merges: { A1: [2, 2] } }).sheets[0]; assert.deepEqual(commonStyle(m, keysOf(box)), { s: { b: true }, mixed: new Set() })
})
test('Nur Geändertes wird übernommen, alles in einem Schritt', () => {
  const t = table({ A1: { b: true, c: '#FF0000' }, B1: { i: true, fit: true, u: true, ud: true } }), s = t.sheets[0], keys = keysOf(box)
  const { ops } = formatOps(s, box, keys, { style: { c: '#0000FF', wrap: true, u: null }, edges: { top: { n: 3, c: '#112233' } } })
  assert.equal(ops.length, 1)
  const r = run(t, ops), c = r.table.sheets[0].cells
  assert.deepEqual(c.A1.s, { b: true, c: '#0000FF', wrap: true, bt: 3, btc: '#112233' }); assert.deepEqual(c.B1.s, { i: true, c: '#0000FF', wrap: true, bt: 3, btc: '#112233' }); assert.deepEqual(c.B2.s, { c: '#0000FF', wrap: true })
  assert.deepEqual(run(r.table, r.step.back).table.sheets[0].cells, s.cells)
  assert.deepEqual(formatOps(s, box, keys, {}).ops, []); assert.deepEqual(formatOps(s, box, ['A1'], { style: { b: true } }).ops, [])
  assert.deepEqual(run(t, formatOps(s, box, ['A1'], { style: { ind: 2 } }).ops).table.sheets[0].cells.A1.s, { b: true, c: '#FF0000', ind: 2, al: 'left' })
})
test('Verbinden im selben Schritt: der Inhalt nimmt das neue Zahlenformat mit', () => {
  const t = table({}); t.sheets[0].cells = { B2: { v: 5, s: { nf: { k: 'num', d: 2 } } } }
  const x = formatOps(t.sheets[0], box, keysOf(box), { style: { nf: { k: 'pct', d: 0 } }, merge: true }), r = run(t, x.ops)
  assert.equal(r.table.sheets[0].cells.A1.v, 5); assert.deepEqual(r.table.sheets[0].cells.A1.s!.nf, { k: 'pct', d: 0 }); assert.deepEqual(r.table.sheets[0].merges, { A1: [2, 2] })
  assert.deepEqual(run(r.table, r.step.back).table.sheets[0].cells, t.sheets[0].cells)
  assert.equal(run(r.table, formatOps(r.table.sheets[0], box, keysOf(box), { merge: false }).ops).table.sheets[0].merges?.A1, undefined)
})
test('Rahmen: Linienart, Farbe, innen, Diagonalen und Nachbarzellen', () => {
  const t = table({ C1: { bl: 1, blc: '#FF0000' }, A3: { bt: 2 } }), go = (x: Table, ops: Op[]) => run(x, ops).table
  let r = go(t, borderOps(t.sheets[0], box, 'outer', { n: 6, c: '#00AA00' })), c = r.sheets[0].cells
  assert.deepEqual(c.A1.s, { bt: 6, btc: '#00AA00', bl: 6, blc: '#00AA00' }); assert.equal(c.C1.s, undefined); assert.equal(c.A3.s, undefined)
  assert.deepEqual(commonEdges(r.sheets[0], box), { top: { n: 6, c: '#00AA00' }, right: { n: 6, c: '#00AA00' }, bottom: { n: 6, c: '#00AA00' }, left: { n: 6, c: '#00AA00' }, h: null, v: null, dd: null, du: null })
  r = go(r, borderOps(r.sheets[0], box, 'in')); c = r.sheets[0].cells
  assert.deepEqual(c.B2.s, { bt: 1, bl: 1, bb: 6, bbc: '#00AA00', br: 6, brc: '#00AA00' })
  r = go(r, edgeOps(r.sheets[0], box, { top: { n: 5 }, dd: { n: 1, c: '#123456' } })); c = r.sheets[0].cells
  assert.deepEqual(c.A1.s, { bt: 5, bl: 6, blc: '#00AA00', dd: 1, dc: '#123456' })
  const one = go(t, borderOps(t.sheets[0], { r1: 0, c1: 0, r2: 0, c2: 0 }, 'all')); assert.equal(commonEdges(one.sheets[0], { r1: 0, c1: 0, r2: 0, c2: 1 }).bottom, 'mixed')
  // Die Kante steht an der Nachbarzelle und zählt trotzdem
  assert.deepEqual(commonEdges(table({ A1: { bb: 3 } }).sheets[0], { r1: 1, c1: 0, r2: 1, c2: 0 }).top, { n: 3 })
  r = go(r, borderOps(r.sheets[0], box, 'none')); for (const k of ['A1', 'B1', 'A2', 'B2']) assert.equal(r.sheets[0].cells[k]?.s, undefined)
})
test('Druck und Dokument zeigen Farbe, Linien und Ausrichtung', () => {
  const st: Style = { nf: code('0;[Red]-0'), bt: 6, btc: '#00AA00', dd: 1, vp: 'sup', u: true, ud: true, st: true }, t = table({}); t.sheets[0].cells = { A1: { v: -5, s: st }, B1: { v: 'ein langer Text der sicher umbricht und gestreckt wird', s: { al: 'justify' } } }
  const html = JSON.stringify(calcSpec({ id: 'abcd', table: t, priv: [], rows: 1, cols: 2, lines: 'none' }))
  for (const x of ['border-top:3px double #00AA00', 'color:#FF0000', 'text-align:justify', 'linear-gradient(to top right', 'underline double', 'vertical-align:super', '-5']) assert.ok(html.includes(x), x)
  const page = buildPages({ table: t, sheets: [{ sheet: t.sheets[0], vals: compute(t).s, setup: defaultSetup() }], file: 'x', now: new Date(), lang: 'de' }).pages.join('')
  for (const x of ['border-top:3px double #00AA00', 'color:#FF0000', 'text-align-last:justify', '<line x1="0" y1="0" x2="100%" y2="100%"', 'top:-2.7px', 'text-decoration:line-through']) assert.ok(page.includes(x), x)
})
test('Dialog: Wechsel der Kategorie', () => {
  assert.deepEqual(pickCategory(null, 'num'), { cat: 'num', d: 2, group: true, red: false }); assert.deepEqual(pickCategory({ cat: 'cur', d: 0, cur: 'EUR', red: false }, 'custom'), { cat: 'custom', code: '#,##0 [$€-407]' })
  assert.deepEqual(pickCategory(null, 'custom'), { cat: 'custom', code: 'General' }); assert.deepEqual(pickCategory({ cat: 'date' }, 'custom'), { cat: 'custom', code: 'dd/mm/yyyy' })
  for (const c of CATEGORIES) { const x = pickCategory(null, c); assert.equal(pickCategory(x, c), x); if (c !== 'custom') assert.deepEqual(settingsOf(formatOf(x)), x) }
  for (const c of CUSTOM_CODES) { assert.ok(isCode(c), c); assert.equal(neutralCode(localCode(c, 'de'), 'de'), c) }
})
test('Dialog: abhängige Felder', () => {
  const now = (s: Record<string, unknown>) => (k: string) => s[k]
  assert.deepEqual(follow({ wrap: true }, now({ fit: MIXED })), { wrap: true, fit: null }); assert.deepEqual(follow({ wrap: true }, now({})), { wrap: true }); assert.deepEqual(follow({ fit: true }, now({ wrap: true })), { fit: true, wrap: null })
  assert.deepEqual(follow({ ind: 2 }, now({ al: 'center' })), { ind: 2, al: 'left' }); assert.deepEqual(follow({ ind: 2 }, now({ al: 'right' })), { ind: 2 }); assert.deepEqual(follow({ ind: 2 }, now({ al: MIXED })), { ind: 2 })
  assert.deepEqual(follow({ al: 'center' }, now({ ind: 2 })), { al: 'center', ind: null }); assert.deepEqual(follow({ al: null }, now({ ind: MIXED })), { al: null, ind: null }); assert.deepEqual(follow({ al: 'right' }, now({ ind: 2 })), { al: 'right' })
})
test('Dialog: Zahlen und Farben eingeben', () => {
  assert.deepEqual(['10', '10,5', '0', '401', 'x', '', '1e2', '−45°'].map(x => readNumber(x, -90, 400, false)), [10, 10.5, 0, null, null, null, null, -45]); assert.equal(readNumber('1,5', 0, 20), null); assert.equal(readNumber('3', 0, 20), 3)
  assert.deepEqual(['#ff0000', '0a3', ' 1565C0 ', '#12', 'red', '#1234567'].map(readHex), ['#FF0000', '#00AA33', '#1565C0', null, null, null])
})
test('Dialog: Kanten anklicken und Schnellwahl', () => {
  const now: EdgeMap = { top: { n: 1 }, right: null, bottom: 'mixed', left: null, h: null, dd: { n: 1 }, du: null }
  assert.deepEqual(clickEdge(now, 'top', { n: 1 }), { top: null }); assert.deepEqual(clickEdge(now, 'top', { n: 1, c: '#FF0000' }), { top: { n: 1, c: '#FF0000' } }); assert.deepEqual(clickEdge(now, 'bottom', { n: 2 }), { bottom: { n: 2 } }); assert.deepEqual(clickEdge(now, 'top', null), { top: null })
  assert.deepEqual(clickEdge(now, 'du', { n: 3, c: '#FF0000' }), { du: { n: 3, c: '#FF0000' }, dd: { n: 3, c: '#FF0000' } })
  assert.deepEqual(presetEdges(now, 'none', { n: 1 }), { top: null, right: null, bottom: null, left: null, h: null, dd: null, du: null }); assert.deepEqual(presetEdges(now, 'in', { n: 4 }), { h: { n: 4 } }); assert.deepEqual(Object.keys(presetEdges(now, 'outer', { n: 4 })), ['top', 'right', 'bottom', 'left'])
  assert.deepEqual([[50, 2], [50, 49], [98, 30], [25, 12.5], [25, 37.5], [75, 12.5]].map(([x, y]) => edgeAt(x, y, 100, 50, {}, 5)), ['top', 'bottom', 'right', 'dd', 'du', 'du'])
  assert.deepEqual([[51, 12], [25, 25], [25, 12.5]].map(([x, y]) => edgeAt(x, y, 100, 50, { h: null, v: null }, 5)), ['v', 'h', 'dd']); assert.equal(edgeAt(50, 12, 100, 100, {}, 5), null)
})
test('Dialog: Zustand von „Zellen verbinden“', () => {
  const s = table({}, { merges: { A1: [2, 2] } }).sheets[0]
  assert.equal(mergeState(s, box), true); assert.equal(mergeState(s, { ...box, r2: 4 }), 'mixed'); assert.equal(mergeState(s, { r1: 5, c1: 5, r2: 6, c2: 6 }), false)
})
// [/feature:cellformat]
