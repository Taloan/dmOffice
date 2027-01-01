// [feature:officeprint]
// Im Druckdialog gewählte Einrichtung: Sie steht danach im Blatt, geht mit in die Excel-Datei, lässt sich zurücknehmen und verträgt sich mit den Änderungen anderer
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readOps, rebase } from '../src/office/collab.ts'
import { type Print } from '../src/office/outline.ts'
import { chosen, defaultSetup, hasPageNo, type Over, printChange, setupOf } from '../src/office/printPlan.ts'
import { apply, invert, type Op, readTable, type Table, writeTable } from '../src/office/table.ts'
import { exportOds, exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

const start = (print?: Print): Table => ({ format: 'dmtable', version: 1, lang: 'de', sheets: [{ id: 's', name: 'Eins', cells: { A1: { v: 1 }, B3: { v: 2 } }, ...(print ? { print } : {}) }] })
const step = (t: Table, o: Over): Op => ({ t: 'print', s: 's', c: printChange(t.sheets[0].print, o, 'Seite') })
const ALL: Over = { land: true, paper: 'a3', scale: { k: 'fit', w: 1, h: 0 }, grid: true, heads: true, pageNums: true }
const same = (t: Table) => { const s = setupOf(t.sheets[0].print); return { land: s.land, paper: s.paper, scale: s.scale, grid: s.grid, heads: s.heads, pageNums: hasPageNo(t.sheets[0].print) } }

describe('Druckeinrichtung im Blatt', () => {
  it('alles Gewählte steht nach dem Schritt im Blatt, auch nach dem Speichern und Öffnen', () => {
    const t = start(), next = readTable(writeTable(apply(t, step(t, ALL))), 'x')
    assert.deepEqual(same(next), ALL)
    assert.deepEqual(chosen(undefined, ALL, 'Seite'), setupOf(next.sheets[0].print))
    assert.equal(next.sheets[0].print?.hf?.oddFooter, '&CSeite &P / &N')
  })
  it('nichts gewählt oder dasselbe wie vorher: kein Schritt', () => {
    const t = start(), next = apply(t, step(t, ALL))
    assert.deepEqual(printChange(undefined, {}, 'Seite'), {})
    assert.deepEqual(printChange(undefined, { land: false, paper: 'a4', scale: { k: 'pct', pct: 100 }, grid: false, heads: false, pageNums: false }, 'Seite'), {})
    assert.deepEqual(printChange(next.sheets[0].print, ALL, 'Seite'), {})
  })
  it('zurück auf den Standard: Es gilt wieder, was ohne Angaben gilt', () => {
    const t = start(), a = apply(t, step(t, ALL)), b = apply(a, step(a, { land: false, paper: 'a4', scale: { k: 'pct', pct: 100 }, grid: false, heads: false, pageNums: false })), d = defaultSetup(), s = setupOf(b.sheets[0].print)
    assert.deepEqual([s.land, s.paper, s.scale, s.grid, s.heads, s.hf.oddFooter], [d.land, d.paper, d.scale, d.grid, d.heads, undefined])
  })
  it('Angaben aus Excel, die der Dialog nicht zeigt, bleiben stehen', () => {
    const was: Print = { area: [[0, 0, 2, 1]], rows: [0, 0], margins: { left: '0.5' }, page: { paperSize: '9', pageOrder: 'overThenDown' }, opts: { horizontalCentered: '1' }, hf: { oddHeader: '&LFirma', oddFooter: '&LStand &D' } }
    const t = start(was), p = apply(t, step(t, ALL)).sheets[0].print!
    assert.deepEqual([p.area, p.rows, p.margins, p.page?.pageOrder, p.opts?.horizontalCentered, p.hf?.oddHeader], [was.area, was.rows, was.margins, 'overThenDown', '1', '&LFirma'])
    assert.equal(p.hf?.oddFooter, '&LStand &D&CSeite &P / &N')
    // Die Seitenzahl verschwindet wieder, der übrige Text nicht
    assert.equal(p.hf && printChange(p, { pageNums: false }, 'Seite')['hf.oddFooter'], '&LStand &D')
  })
  it('Seitenzahl in jeder Fußzeile, die gilt; ein &-Zeichen im Text ist keine', () => {
    assert.deepEqual(printChange({ hf: { differentFirst: '1', firstFooter: '&CA && P' }, page: { paperSize: '9' } }, { pageNums: true }, 'Seite'), { 'hf.oddFooter': '&CSeite &P / &N', 'hf.firstFooter': '&CA && P&RSeite &P / &N' })
    assert.equal(hasPageNo({ hf: { oddFooter: 'Müller &&Partner' } }), false)
    assert.equal(hasPageNo({ hf: { evenFooter: '&P' } }), false)
  })
  it('Papier, das dmOffice nicht kennt, bleibt, bis jemand eines wählt', () => {
    const p: Print = { page: { paperSize: '70' } }
    assert.deepEqual(printChange(p, { land: true }, 'Seite'), { 'page.orientation': 'landscape' })
    assert.deepEqual(printChange(p, { paper: 'a4' }, 'Seite'), { 'page.paperSize': '9' })
  })
  it('Rückgängig und Wiederholen', () => {
    for (const was of [undefined, { page: { orientation: 'landscape', scale: '80' }, hf: { oddFooter: '&LX' } } as Print]) {
      const t = start(was), op = step(t, { ...ALL, land: !was }), next = apply(t, op), back = invert(t, op)
      const undone = back.reduce(apply, next); assert.deepEqual(undone, t)
      assert.deepEqual(apply(undone, op), next)
    }
  })
  it('Excel-Datei: dieselben Angaben in der Datei und nach dem Öffnen', async () => {
    const t = start(), next = apply(t, step(t, ALL)), out = await exportXlsx(next), xml = new TextDecoder().decode((await openZip(out.data, LIMITS).read('xl/worksheets/sheet1.xml'))!)
    assert.match(xml, /<pageSetUpPr fitToPage="1"\/>/); assert.match(xml, /<printOptions gridLines="1" headings="1"\/>/)
    assert.match(xml, /<pageSetup [^>]*orientation="landscape"/); assert.match(xml, /<pageSetup [^>]*paperSize="8"/); assert.match(xml, /<pageSetup [^>]*fitToWidth="1" fitToHeight="0"/)
    assert.match(xml, /<oddFooter>&amp;CSeite &amp;P \/ &amp;N<\/oddFooter>/)
    assert.deepEqual(same((await importSheet('a.xlsx', out.data, 'de', LIMITS, true)).table), ALL)
  })
  it('Excel-Datei: Neben jeder Angabe steht das Papier, das der Dialog zeigt', () => {
    assert.deepEqual(printChange(undefined, { land: true }, 'Seite'), { 'page.orientation': 'landscape', 'page.paperSize': '9' })
  })
})

describe('Druckeinrichtung gemeinsam bearbeiten', () => {
  const t = start(), land = step(t, { land: true }), grid = step(t, { grid: true })
  it('Schritte anderer werden gelesen, Fremdes darin fällt weg', () => {
    assert.deepEqual(readOps(JSON.parse(JSON.stringify([land]))), [land])
    assert.deepEqual(readOps([{ t: 'print', s: 's', c: { 'page.orientation': '<x>', 'page.fremd': '1', '__proto__.x': '1', fit: '2', 'opts.gridLines': '1' } }]), [{ t: 'print', s: 's', c: { 'opts.gridLines': '1' } }])
    assert.deepEqual(readOps([{ t: 'print', s: 's', c: { fremd: '1' } }]), [])
  })
  it('zwei ändern Verschiedenes: beides gilt, und Rückgängig nimmt nur das Eigene zurück', () => {
    const both = [land, ...rebase(t, [[grid]], land).groups[0]].reduce(apply, t), s = setupOf(both.sheets[0].print)
    assert.deepEqual([s.land, s.grid], [true, true])
    const back = rebase(apply(t, land), [invert(t, land)], grid, true).groups[0].reduce(apply, apply(apply(t, land), grid)), b = setupOf(back.sheets[0].print)
    assert.deepEqual([b.land, b.grid], [false, true])
  })
  it('ein anderer wählt danach einen anderen Maßstab: Rückgängig lässt ihn ganz stehen', () => {
    const mine = step(t, { scale: { k: 'fit', w: 1, h: 0 } }), one = apply(t, mine), theirs = step(one, { scale: { k: 'fit', w: 1, h: 1 } }), two = apply(one, theirs)
    assert.deepEqual(setupOf(rebase(one, [invert(t, mine)], theirs, true).groups[0].reduce(apply, two).sheets[0].print).scale, { k: 'fit', w: 1, h: 1 })
  })
  it('Zeilen eines anderen verschieben den Schritt nicht', () => {
    const ins: Op = { t: 'ins', s: 's', axis: 'row', at: 0, n: 2 }
    assert.deepEqual(rebase(t, [[land]], ins).groups[0], [land])
  })
})
// [/feature:officeprint]
