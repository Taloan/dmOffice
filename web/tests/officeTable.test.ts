import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dateSerial, fromLocal, isError, moveFormula, shiftFormula, toLocal } from '../src/office/formula.ts'
import { apply, compute, type Content, editText, emptyTable, invert, type Op, preview, readInput, readStyle, readTable, show, type Table, transformAll, writeTable } from '../src/office/table.ts'

const make = (cells: Record<string, number | string>, name = 'A'): Table => {
  const t = emptyTable(name)
  t.sheets[0].id = 's'
  return apply(t, { t: 'val', s: 's', c: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, (typeof v === 'string' && v[0] === '=' ? { f: v.slice(1) } : { v }) as Content])) })
}
const value = (t: Table, k: string, s = 's') => { const v = compute(t, () => new Date(2026, 11, 15, 12)) [s].get(k); return isError(v) ? v.err : v }
const calc = (f: string, cells: Record<string, number | string> = {}) => value(make({ ...cells, Z99: '=' + f }), 'Z99')
const plain = (t: Table) => JSON.parse(JSON.stringify(t.sheets.map(s => ({ ...s, cols: s.cols && Object.keys(s.cols).length ? s.cols : undefined, cells: Object.fromEntries(Object.entries(s.cells).sort()) }))))

describe('Tabelle: rechnen', () => {
  it('Vorrang, Prozent, Vergleich, Text', () => {
    assert.equal(calc('1+2*3'), 7); assert.equal(calc('(1+2)*3'), 9); assert.equal(calc('-2^2'), 4); assert.equal(calc('200*19%'), 38)
    assert.equal(calc('"a"&1+1'), 'a2'); assert.equal(calc('2>=2'), true); assert.equal(calc('1/0'), '#DIV/0!'); assert.equal(calc('GIBTSNICHT(1)'), '#NAME?'); assert.equal(calc('1+'), '#NAME?')
  })
  it('Funktionen über Bereiche', () => {
    const c = { A1: 10, A2: 20, A3: 'x', A4: 30, B1: 'Miete', B2: 'Strom', B4: 'Miete' }
    assert.equal(calc('SUM(A1:A4)', c), 60); assert.equal(calc('AVERAGE(A1:A4)', c), 20); assert.equal(calc('COUNT(A1:A9)', c), 3); assert.equal(calc('COUNTA(A:A)', c), 4)
    assert.equal(calc('SUMIF(B1:B4,"miete",A1:A4)', c), 40); assert.equal(calc('COUNTIF(A1:A4,">10")', c), 2); assert.equal(calc('SUMIFS(A1:A4,B1:B4,"Mi*",A1:A4,">10")', c), 30)
    assert.equal(calc('VLOOKUP("Strom",B1:B4,1,FALSE)', c), 'Strom'); assert.equal(calc('XLOOKUP("Strom",B1:B4,A1:A4)', c), 20); assert.equal(calc('XLOOKUP("Gas",B1:B4,A1:A4,"fehlt")', c), 'fehlt')
    assert.equal(calc('INDEX(A1:B4,2,2)', c), 'Strom'); assert.equal(calc('MATCH(20,A1:A4,0)', c), 2); assert.equal(calc('MATCH(99,A1:A4,0)', c), '#N/A')
    assert.equal(calc('IFERROR(1/0,"–")'), '–'); assert.equal(calc('IF(A1>5,"ja","nein")', c), 'ja')
  })
  it('kaufmännisch runden', () => { assert.equal(calc('ROUND(1.005,2)'), 1.01); assert.equal(calc('ROUND(-2.5,0)'), -3); assert.equal(calc('ROUNDDOWN(1.29,1)'), 1.2); assert.equal(calc('ROUND(1234,-2)'), 1200) })
  it('Datum wie Excel', () => {
    assert.equal(calc('DATE(2026,12,15)'), 46371); assert.equal(calc('TODAY()'), 46371); assert.equal(calc('EDATE(DATE(2026,1,31),1)'), dateSerial(2026, 2, 28))
    assert.equal(calc('WEEKDAY(DATE(2026,12,15),2)'), 2); assert.equal(calc('DAYS(DATE(2027,1,1),DATE(2026,12,15))'), 17)
  })
  it('Rate', () => assert.equal(Math.round((calc('PMT(0.05/12,120,-10000)') as number) * 100) / 100, 106.07))
  it('lange Kette, Kreis, Blattbezug', () => {
    const c: Record<string, number | string> = { A1: 1 }
    for (let i = 2; i <= 20000; i++) c['A' + i] = `=A${i - 1}+1`
    assert.equal(value(make(Object.fromEntries(Object.entries(c).reverse())), 'A20000'), 20000)
    const k = make({ A1: '=B1', B1: '=A1+1', C1: '=1', D1: '=SUM(D1:D2)' })
    assert.equal(value(k, 'A1'), '#CIRC!'); assert.equal(value(k, 'B1'), '#CIRC!'); assert.equal(value(k, 'D1'), '#CIRC!'); assert.equal(value(k, 'C1'), 1)
    let t = make({ A1: 5 }, 'Mein Haus')
    t = apply(t, { t: 'addSheet', at: 1, sheet: { id: 'z', name: 'Z', cells: { A1: { f: "'Mein Haus'!A1*2" }, A2: { f: 'Weg!A1' } } } })
    assert.equal(value(t, 'A1', 'z'), 10); assert.equal(value(t, 'A2', 'z'), '#REF!')
    t = apply(t, { t: 'renSheet', s: 's', name: 'Haus' })
    assert.equal(t.sheets[1].cells.A1.f, 'Haus!A1*2'); assert.equal(value(t, 'A1', 'z'), 10)
  })
})

describe('Tabelle: Schreibweisen', () => {
  it('Formel deutsch und englisch', () => {
    assert.equal(fromLocal('summe(a1:a3;1,5)', 'de'), 'SUM(A1:A3,1.5)'); assert.equal(toLocal('SUM(A1:A3,1.5)', 'de'), 'SUMME(A1:A3;1,5)')
    assert.equal(fromLocal('zählenwenn(B:B;"a;b,c")', 'de'), 'COUNTIF(B:B,"a;b,c")'); assert.equal(toLocal('COUNTA(A1)', 'de'), 'ANZAHL2(A1)'); assert.equal(fromLocal('ANZAHL2(A1)', 'de'), 'COUNTA(A1)')
  })
  it('Eingabe deuten', () => {
    assert.deepEqual(readInput('1.234,56', 'de'), { v: 1234.56 }); assert.deepEqual(readInput('12,50 €', 'de'), { v: 12.5, nf: { k: 'cur', cur: 'EUR' } })
    assert.deepEqual(readInput('19 %', 'de'), { v: 0.19, nf: { k: 'pct', d: 0 } }); assert.deepEqual(readInput('15.12.2026', 'de'), { v: 46371, nf: { k: 'date' } })
    assert.deepEqual(readInput('31.02.2026', 'de'), { v: '31.02.2026' }); assert.deepEqual(readInput('01234', 'de'), { v: '01234' }); assert.deepEqual(readInput('0,5', 'de'), { v: 0.5 })
    assert.deepEqual(readInput('1.5', 'de'), { v: '1.5' }); assert.deepEqual(readInput('1,234.5', 'en'), { v: 1234.5 }); assert.deepEqual(readInput("'12", 'de'), { v: '12' }); assert.deepEqual(readInput('1234567890123456', 'de'), { v: '1234567890123456' })
    assert.deepEqual(readInput('-5', 'de'), { v: -5 }); assert.deepEqual(readInput('12 Eier', 'de'), { v: '12 Eier' })
  })
  it('anzeigen und wieder bearbeiten', () => {
    assert.equal(show(1234.5, { k: 'cur', cur: 'EUR' }, 'de'), '1.234,50 €'); assert.equal(show(0.1 + 0.2, undefined, 'de'), '0,3'); assert.equal(show(46371, { k: 'date' }, 'de'), '15.12.2026'); assert.equal(show(-0.001, { k: 'num' }, 'de'), '0,00')
    assert.equal(show({ err: '#REF!' }, undefined, 'de'), '#BEZUG!')
    for (const [v, nf] of [[0.19, { k: 'pct' }], [46371, { k: 'date' }], [12.5, { k: 'cur' }], ['01234', undefined], ['12', undefined], ['=x', undefined]] as const)
      assert.equal(readInput(editText(v, nf as never, 'de'), 'de').v, v)
  })
})

describe('Tabelle: Bezüge', () => {
  it('kopieren', () => { assert.equal(moveFormula('A1+$A$1+A$1', 1, 1), 'B2+$A$1+B$1'); assert.equal(moveFormula('A1', -1, 0), '#REF!') })
  it('einfügen und löschen', () => {
    assert.equal(shiftFormula('SUM(A1:A5)', 'A', true, 'row', 2, 1), 'SUM(A1:A6)'); assert.equal(shiftFormula('SUM(A1:A5)', 'A', true, 'row', 3, -2), 'SUM(A1:A3)')
    assert.equal(shiftFormula('A3', 'A', true, 'row', 2, -1), '#REF!'); assert.equal(shiftFormula('A3+B!A3', 'B', false, 'row', 0, 1), 'A3+B!A4'); assert.equal(shiftFormula('SUM(A:B)', 'A', true, 'col', 1, 1), 'SUM(A:C)')
  })
})

describe('Tabelle: Schritte', () => {
  const base = () => apply(apply(make({ A1: 1, A2: 2, A3: 3, A4: 4, B2: 'x', C1: '=SUM(A1:A4)', C2: '=A2' }), { t: 'style', s: 's', c: { A2: { b: true, c: '#C00000' } } }), { t: 'width', s: 's', c: { 1: 200 } })
  const ops: Op[] = [
    { t: 'val', s: 's', c: { A2: { v: 9 }, A9: { f: 'A3*2' }, B2: null } }, { t: 'style', s: 's', c: { A2: { b: false }, A3: { i: true } } }, { t: 'style', s: 's', c: { A2: null } },
    { t: 'width', s: 's', c: { 0: 50, 1: null } }, { t: 'ins', s: 's', axis: 'row', at: 1, n: 2 }, { t: 'del', s: 's', axis: 'row', at: 1, n: 2 }, { t: 'del', s: 's', axis: 'col', at: 0, n: 2 }, { t: 'ins', s: 's', axis: 'col', at: 1, n: 1 },
    { t: 'del', s: 's', axis: 'row', at: 0, n: 3 }, { t: 'ins', s: 's', axis: 'row', at: 3, n: 1 }, { t: 'addSheet', at: 1, sheet: { id: 'n', name: 'Neu', cells: {} } }, { t: 'renSheet', s: 's', name: 'Anders' },
  ]
  it('jeder Schritt lässt sich zurücknehmen', () => {
    for (const op of ops) { const t = base(), back = invert(t, op).reduce(apply, apply(t, op)); assert.deepEqual(plain(back), plain(t), JSON.stringify(op)) }
  })
  it('gelöschtes Blatt samt Inhalt zurück', () => { const t = apply(base(), ops[10]); assert.deepEqual(plain(invert(t, { t: 'delSheet', s: 's' }).reduce(apply, apply(t, { t: 'delSheet', s: 's' }))), plain(t)) })
  it('Formel und Zeile gleichzeitig: Eingabe landet in der richtigen Zelle', () => {
    const t = base(), mine: Op = { t: 'val', s: 's', c: { B3: { f: 'A3*2' } } }, other: Op = { t: 'ins', s: 's', axis: 'row', at: 1, n: 1 }
    const r = transformAll(mine, other, 'A').reduce(apply, apply(t, other))
    assert.equal(r.sheets[0].cells.B4.f, 'A4*2'); assert.equal(value(r, 'B4'), 6)
  })
  it('zwei löschen überschneidend: jede Zeile genau einmal weg', () => {
    for (let a = 0; a < 5; a++) for (let n = 1; n < 4; n++) for (let b = 0; b < 5; b++) for (let m = 1; m < 4; m++) {
      const t = make(Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['A' + (i + 1), i]))), x: Op = { t: 'del', s: 's', axis: 'row', at: a, n }, y: Op = { t: 'del', s: 's', axis: 'row', at: b, n: m }
      const r = transformAll(x, y, 'A').reduce(apply, apply(t, y)), left = Object.values(r.sheets[0].cells).map(c => c.v as number).sort((p, q) => p - q)
      assert.deepEqual(left, Array.from({ length: 9 }, (_, i) => i).filter(i => !(i >= a && i < a + n) && !(i >= b && i < b + m)), JSON.stringify([x, y]))
      // einfügen statt löschen: Neues bleibt stehen
      const ins: Op = { t: 'ins', s: 's', axis: 'row', at: b, n: m }, filled = apply(apply(t, ins), { t: 'val', s: 's', c: { ['A' + (b + 1)]: { v: 99 } } })
      const z = Object.values(transformAll(x, ins, 'A').reduce(apply, filled).sheets[0].cells).map(c => c.v as number).sort((p, q) => p - q)
      assert.deepEqual(z, [...Array.from({ length: 9 }, (_, i) => i).filter(i => !(i >= a && i < a + n)), 99], JSON.stringify([x, ins]))
    }
  })
  it('lesen und schreiben', () => {
    const t = base(); assert.deepEqual(readTable(writeTable(t), 'x'), t); assert.equal(readTable('', 'Tabelle 1').sheets[0].name, 'Tabelle 1')
    assert.throws(() => readTable('{"format":"anders"}', 'x')); assert.throws(() => readTable('kaputt', 'x')); assert.throws(() => readTable('{"format":"dmtable","version":2,"sheets":[{}]}', 'x'))
  })
})

describe('Verknüpfung zur Quelle', () => {
  const l = { k: 'dms', id: '12', name: 'Rechnung', page: 2, box: [0.1, 0.2, 0.5, 0.25] as [number, number, number, number], ver: 'x', mode: 'fixed' as const, at: '2026-12-15' }
  const t = apply(make({ A1: 5, B2: '=A1', C3: 'x' }), { t: 'link', s: 's', c: { A1: l, B2: l } })
  it('bleibt beim Formatieren und Einfügen, fällt beim Überschreiben weg', () => {
    assert.deepEqual(apply(t, { t: 'style', s: 's', c: { A1: { b: true } } }).sheets[0].cells.A1, { v: 5, s: { b: true }, l })
    assert.deepEqual(apply(t, { t: 'ins', s: 's', axis: 'row', at: 0, n: 2 }).sheets[0].cells.B4, { f: 'A3', l })
    assert.deepEqual(apply(t, { t: 'val', s: 's', c: { A1: { v: 6 } } }).sheets[0].cells.A1, { v: 6 }); assert.deepEqual(apply(t, { t: 'link', s: 's', c: { A1: null } }).sheets[0].cells.A1, { v: 5 })
  })
  it('kommt mit Rückgängig zurück', () => {
    const ops: Op[] = [{ t: 'val', s: 's', c: { A1: { v: 6 }, C3: null } }, { t: 'link', s: 's', c: { A1: null, C3: l } }, { t: 'del', s: 's', axis: 'row', at: 0, n: 1 }, { t: 'style', s: 's', c: { A1: { b: true } } }]
    for (const op of ops) assert.deepEqual(plain(invert(t, op).reduce(apply, apply(t, op))), plain(t), JSON.stringify(op))
  })
  it('wandert beim gleichzeitigen Bearbeiten mit', () => {
    const op: Op = { t: 'link', s: 's', c: { A1: l, C3: l } }
    assert.deepEqual(transformAll(op, { t: 'ins', s: 's', axis: 'row', at: 1, n: 1 }, 'A'), [{ ...op, c: { A1: l, C4: l } }]); assert.deepEqual(transformAll(op, { t: 'del', s: 's', axis: 'row', at: 0, n: 3 }, 'A'), [])
    assert.deepEqual(transformAll(op, { t: 'ins', s: 'z', axis: 'row', at: 1, n: 1 }, 'Z'), [op])
  })
  it('lesen: Unbekanntes fällt weg, die Zelle bleibt', () => {
    const read = (x: unknown) => readTable(JSON.stringify({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'A', cells: { A1: { v: 5, l: x } } }] }), 'A').sheets[0].cells.A1
    assert.deepEqual(read(l), { v: 5, l }); assert.deepEqual(read({ ...l, box: [0, 2, 0, 0], page: 'x', neu: 1 }), { v: 5, l: { k: 'dms', id: '12', name: 'Rechnung', ver: 'x', mode: 'fixed', at: '2026-12-15' } })
    assert.deepEqual(read({ k: 'dms' }), { v: 5 }); assert.deepEqual(read('x'), { v: 5 }); assert.deepEqual(read(null), { v: 5 })
  })
})

describe('Tabelle: Zusammenspiel mit der Berechnung', () => {
  it('ZEILE, SPALTE ohne Angabe, TEILERGEBNIS ohne Doppeltes', () => {
    assert.equal(calc('ROW()'), 99); assert.equal(calc('COLUMN()'), 26); assert.equal(calc('ROW(Z99)'), 99)
    const t = make({ A1: 1, A2: 2, A3: '=SUBTOTAL(9,A1:A2)', A4: 5, A5: '=SUBTOTAL(9,A1:A4)', A6: '=SUM(A1:A4)', B1: '="SUBTOTAL("', B2: '=SUBTOTAL(3,B1:B1)' })
    assert.equal(value(t, 'A5'), 8); assert.equal(value(t, 'A6'), 11); assert.equal(value(t, 'B2'), 1); assert.equal(preview(t, compute(t), 's', 'C1', 'SUBTOTAL(9,A1:A4)'), 8); assert.equal(preview(t, compute(t), 's', 'C7', 'ROW()'), 7)
  })
  it('Sprache der Tabelle bleibt in der Datei', () => {
    const f = { ...make({ A1: '=VALUE("1.234")', A2: '=TEXT(46000,"MMMM")' }) }, en: Table = { ...f, lang: 'en' }
    assert.deepEqual([value(f, 'A1'), value(f, 'A2')], [1234, 'Dezember']); assert.deepEqual([value(en, 'A1'), value(en, 'A2')], [1.234, 'December'])
    assert.equal(readTable(writeTable(apply(en, { t: 'val', s: 's', c: { B1: { v: 1 } } })), 'x').lang, 'en'); assert.equal(readTable(writeTable(f), 'x').lang, undefined); assert.equal(readTable('{"format":"dmtable","version":1,"lang":"xx","sheets":[{"id":"s","name":"A","cells":{}}]}', 'x').lang, undefined); assert.equal(readTable('', 'x', 'en').lang, 'en')
  })
})

describe('Tabelle: Aussehen prüfen', () => {
  const file = (st: unknown) => readTable(JSON.stringify({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'A', cells: { A1: { v: 1, s: st } } }] }), 'x').sheets[0].cells.A1
  it('Übliches bleibt unverändert', () => {
    const ok = { b: true, i: true, u: true, st: true, ff: 'Times New Roman', fs: 10.5, c: '#C4314B', bg: '#dce9f9', al: 'center', va: 'middle', wrap: true, nf: { k: 'cur', d: 0, cur: 'EUR' }, bt: 1, br: 2, bb: 1, bl: 2, rot: -45, ind: 3, fit: true }
    assert.deepEqual(readStyle(ok), ok); assert.deepEqual(file(ok), { v: 1, s: ok }); assert.deepEqual(readStyle({ rot: 255, nf: { k: 'date' } }), { rot: 255, nf: { k: 'date' } })
  })
  it('nichts gelangt ungeprüft ins CSS', () => {
    for (const bad of ['url(https://example.org/p.png)', 'expression(alert(1))', 'javascript:alert(1)', 'red', '#fff', '#12345g', '#1234567', 'var(--x)', 5, {}, ['#000000']]) {
      assert.equal(readStyle({ bg: bad }), undefined); assert.equal(readStyle({ c: bad }), undefined)
      assert.deepEqual(readStyle({ b: true, bg: bad, c: bad }), { b: true }); assert.deepEqual(file({ bg: bad, i: true }), { v: 1, s: { i: true } }); assert.deepEqual(file({ bg: bad }), { v: 1 })
    }
    for (const bad of ['x", url(https://example.org/f)', 'a;b', 'a\\b', 'url(x)', 'a:b', '', 'x'.repeat(61), 5]) assert.equal(readStyle({ ff: bad }), undefined)
    // [feature:cellformat]
    assert.equal(readStyle({ fs: 0, al: 'fill', va: 'bottom', bt: 14, rot: 91, ind: 16, wrap: 'yes', b: 1, nf: { k: 'url(x)' }, neu: 1, __proto__: { bg: '#000000' } }), undefined)
    // [feature:cellformat:else]
    // assert.equal(readStyle({ fs: 0, al: 'justify', va: 'bottom', bt: 3, rot: 91, ind: 16, wrap: 'yes', b: 1, nf: { k: 'url(x)' }, neu: 1, __proto__: { bg: '#000000' } }), undefined)
    // [/feature:cellformat]
    assert.equal(readStyle({ fs: '12px', rot: 0, ind: 1.5, nf: { k: 'num', d: 99 } }), undefined); assert.equal(readStyle({ nf: { k: 'cur', cur: 'url(x)' } }), undefined)
    assert.deepEqual(readStyle({ nf: { k: 'num', d: 2, x: 'url(x)' } }), { nf: { k: 'num', d: 2 } })
    for (const x of [null, 5, 'b', [{ b: true }]]) assert.equal(readStyle(x), undefined)
  })
  it('im Schritt bleibt null (Angabe entfernen), in der Datei nicht', () => {
    assert.deepEqual(readStyle({ bg: null, b: false, neu: null }, true), { bg: null, b: false }); assert.deepEqual(readStyle({ bg: null, b: false }), { b: false })
  })
})
