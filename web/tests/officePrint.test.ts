// [feature:officeprint]
// Tabellen drucken: Seitenaufteilung (Umbrüche, Drucktitel, Druckbereich, Anpassen), Einrichtung aus den Excel-Angaben, Kopf- und Fußzeilen
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readPrint } from '../src/office/outline.ts'
import { bandsFor, cut, defaultSetup, hfText, pageSize, planSheet, setupOf, type Setup } from '../src/office/printPlan.ts'
import { buildPages, planOf, usedArea } from '../src/office/printRender.ts'
import { compute } from '../src/office/compute.ts'
import { keyOf } from '../src/office/formula.ts'
import { emptyTable, type Sheet, type Table } from '../src/office/table.ts'

const A4H = pageSize(defaultSetup()).textH, A4W = pageSize(defaultSetup()).textW
const setup = (o: Partial<Setup> = {}): Setup => ({ ...defaultSetup(), ...o })
const flat = (n: number) => () => n
const est = (t: string) => t.length * 7

describe('cut: eine Achse auf Seiten aufteilen', () => {
  it('füllt Seiten und beginnt eine neue, wenn nichts mehr passt', () => {
    assert.deepEqual(cut({ size: flat(100), from: 0, to: 9, room: 450 }), [[0, 3], [4, 7], [8, 9]])
  })
  it('Umbruch von Hand beginnt vor der genannten Zeile', () => {
    assert.deepEqual(cut({ size: flat(100), from: 0, to: 5, breaks: new Set([2, 5]), room: 1000 }), [[0, 1], [2, 4], [5, 5]])
  })
  it('Umbruch außerhalb des Bereichs oder am Anfang bleibt ohne Wirkung', () => {
    assert.deepEqual(cut({ size: flat(100), from: 3, to: 5, breaks: new Set([0, 3, 9]), room: 1000 }), [[3, 5]])
  })
  it('Drucktitel kehren auf den folgenden Seiten wieder und verkleinern deren Platz', () => {
    // Titel: Zeile 0 (100 hoch); Seite 1 hat 5 Zeilen mit dem Titel, die folgenden 4 und den Titel
    assert.deepEqual(cut({ size: flat(100), from: 0, to: 11, title: [0, 0], room: 500 }), [[0, 4], [5, 8], [9, 11]])
  })
  it('ausgeblendete Zeilen belegen keinen Platz und führen nicht zu leeren Seiten', () => {
    const size = (i: number) => i >= 2 && i <= 5 ? 0 : 100
    assert.deepEqual(cut({ size, from: 0, to: 7, room: 300 }), [[0, 6], [7, 7]])
    assert.deepEqual(cut({ size: i => i >= 3 ? 0 : 100, from: 0, to: 9, room: 1000 }), [[0, 9]])
  })
  it('ein zu großer Eintrag steht allein auf einer Seite', () => {
    assert.deepEqual(cut({ size: i => i === 1 ? 900 : 100, from: 0, to: 3, room: 500 }), [[0, 0], [1, 1], [2, 3]])
  })
})

const sheetInput = (rows: number, cols: number, h = 24, w = 96) => ({ area: [[0, 0, rows - 1, cols - 1]] as [number, number, number, number][], rowSize: flat(h), colSize: flat(w) })

describe('planSheet', () => {
  it('ein Blatt, das passt, ergibt eine Seite', () => {
    const p = planSheet(sheetInput(10, 3), setup())
    assert.equal(p.pages.length, 1); assert.equal(p.scale, 1)
  })
  it('erst nach unten, dann nach rechts, oder umgekehrt', () => {
    const rows = Math.floor(A4H / 24) * 2 + 3, cols = Math.floor(A4W / 96) + 2
    const down = planSheet(sheetInput(rows, cols), setup()).pages, over = planSheet(sheetInput(rows, cols), setup({ down: false })).pages
    assert.equal(down.length, 6); assert.equal(over.length, 6)
    assert.deepEqual(down.slice(0, 3).map(p => p.c[0]), [0, 0, 0]); assert.deepEqual(over.slice(0, 2).map(p => p.r[0]), [0, 0])
    assert.notDeepEqual(down.map(p => [p.r[0], p.c[0]]), over.map(p => [p.r[0], p.c[0]]))
  })
  it('Querformat bietet mehr Breite und weniger Höhe', () => {
    const a = pageSize(setup()), b = pageSize(setup({ land: true }))
    assert.ok(b.textW > a.textW && b.textH < a.textH)
  })
  it('Drucktitel erscheinen auf Folgeseiten, nicht auf der ersten', () => {
    const n = Math.floor(A4H / 24)
    const p = planSheet({ ...sheetInput(n * 2, 2), rows: [0, 1] }, setup()).pages
    assert.equal(p[0].titleRows, undefined); assert.deepEqual(p[1].titleRows, [0, 1])
    assert.ok(p[1].r[0] > 1)
  })
  it('Titelspalten wiederholen sich beim Teilen nach rechts', () => {
    const c = Math.floor(A4W / 96)
    const p = planSheet({ ...sheetInput(3, c + 1), cols: [0, 0] }, setup()).pages
    assert.equal(p.length, 2); assert.deepEqual(p[1].titleCols, [0, 0])
  })
  it('Druckbereich: nur dieser Teil, mehrere Bereiche beginnen je auf eigenen Seiten', () => {
    const p = planSheet({ ...sheetInput(100, 10), area: [[2, 1, 5, 3], [10, 0, 12, 0]] }, setup()).pages
    assert.deepEqual(p.map(x => [x.area, x.r, x.c]), [[0, [2, 5], [1, 3]], [1, [10, 12], [0, 0]]])
  })
  it('Umbrüche von Hand teilen die Seiten', () => {
    const p = planSheet({ ...sheetInput(10, 4), rowBreaks: [3], colBreaks: [2] }, setup()).pages
    assert.equal(p.length, 4)
  })
  it('Anpassen an die Seitenbreite verkleinert, bis alle Spalten auf eine Seite passen', () => {
    const cols = 20, p = planSheet(sheetInput(30, cols), setup({ scale: { k: 'fit', w: 1, h: 0 } }))
    assert.ok(p.scale < 1 && p.scale >= 0.1)
    assert.equal(new Set(p.pages.map(x => x.c[0])).size, 1)
    assert.ok(cols * 96 * p.scale <= A4W + 0.5)
  })
  it('Anpassen vergrößert nie', () => {
    assert.equal(planSheet(sheetInput(2, 2), setup({ scale: { k: 'fit', w: 1, h: 1 } })).scale, 1)
  })
  it('Anpassen auf eine Seite in Breite und Höhe', () => {
    const p = planSheet(sheetInput(200, 20), setup({ scale: { k: 'fit', w: 1, h: 1 } }))
    assert.equal(p.pages.length, 1); assert.ok(p.scale < 0.6)
  })
  it('beim Anpassen entfallen die Umbrüche von Hand in der angepassten Richtung', () => {
    const p = planSheet({ ...sheetInput(10, 4), colBreaks: [2] }, setup({ scale: { k: 'fit', w: 1, h: 0 } }))
    assert.equal(p.pages.length, 1)
    const q = planSheet({ ...sheetInput(10, 4), rowBreaks: [5] }, setup({ scale: { k: 'fit', w: 1, h: 0 } }))
    assert.equal(q.pages.length, 2)
  })
  it('Prozentwert verkleinert den Maßstab und bringt mehr auf eine Seite', () => {
    const rows = Math.floor(A4H / 24) + 5
    assert.equal(planSheet(sheetInput(rows, 1), setup()).pages.length, 2)
    assert.equal(planSheet(sheetInput(rows, 1), setup({ scale: { k: 'pct', pct: 50 } })).pages.length, 1)
  })
  it('Zeilen- und Spaltenköpfe nehmen Platz', () => {
    const rows = Math.floor(A4H / 24)
    assert.equal(planSheet(sheetInput(rows, 1), setup()).pages.length, 1)
    assert.equal(planSheet(sheetInput(rows, 1), setup({ heads: true })).pages.length, 2)
  })
})

describe('setupOf: Angaben aus der Excel-Datei', () => {
  it('ohne Angaben: A4 hoch, 100 %', () => {
    const s = setupOf(undefined)
    assert.equal(s.paper, 'a4'); assert.equal(s.land, false); assert.deepEqual(s.scale, { k: 'pct', pct: 100 })
  })
  it('liest Papier, Ausrichtung, Ränder, Gitternetz, Anpassen und Reihenfolge', () => {
    const p = readPrint({ page: { paperSize: '8', orientation: 'landscape', fitToWidth: '1', fitToHeight: '0', pageOrder: 'overThenDown' }, fit: true, margins: { left: '1', right: '1', top: '2', bottom: '2', header: '0.5', footer: '0.5' }, opts: { gridLines: '1', headings: '1', horizontalCentered: '1' } })
    const s = setupOf(p)
    assert.equal(s.paper, 'a3'); assert.equal(s.land, true); assert.deepEqual(s.scale, { k: 'fit', w: 1, h: 0 })
    assert.deepEqual(s.margins, [50.8, 25.4, 50.8, 25.4]); assert.equal(s.header, 12.7)
    assert.equal(s.grid, true); assert.equal(s.heads, true); assert.equal(s.centerH, true); assert.equal(s.down, false)
  })
  it('Prozentwert ohne Anpassen', () => {
    assert.deepEqual(setupOf(readPrint({ page: { scale: '75' } })).scale, { k: 'pct', pct: 75 })
  })
  it('Anpassen ohne Angabe der Höhe meint eine Seite hoch', () => {
    assert.deepEqual(setupOf(readPrint({ fit: true, page: { fitToWidth: '2' } })).scale, { k: 'fit', w: 2, h: 1 })
  })
  it('Seitenzahl der ersten Seite nur mit useFirstPageNumber', () => {
    assert.equal(setupOf(readPrint({ page: { firstPageNumber: '5' } })).first, 1)
    assert.equal(setupOf(readPrint({ page: { firstPageNumber: '5', useFirstPageNumber: '1' } })).first, 5)
  })
})

describe('Kopf- und Fußzeilen', () => {
  const x = { page: 3, pages: 9, file: 'Bilanz.dmtable', sheet: 'Jahr', now: new Date(2026, 11, 21, 8, 5), lang: 'de' as const }
  it('teilt links, Mitte und rechts', () => {
    assert.deepEqual(hfText('&LLinks&CMitte&RRechts', x), { l: 'Links', c: 'Mitte', r: 'Rechts' })
  })
  it('ohne Teilung steht der Text in der Mitte', () => assert.deepEqual(hfText('Titel', x), { l: '', c: 'Titel', r: '' }))
  it('ersetzt Seite, Seitenzahl, Datei, Blatt, Datum und Zeit', () => {
    assert.deepEqual(hfText('&CSeite &P von &N&R&F &A &D &T', x), { l: '', c: 'Seite 3 von 9', r: 'Bilanz.dmtable Jahr 21.12.2026 08:05' })
    assert.equal(hfText('&C&D', { ...x, lang: 'en' }).c, '21/12/2026')
  })
  it('Schrift- und Farbangaben fallen weg, && bleibt als &', () => {
    assert.equal(hfText('&C&"Arial,Bold"&14Fett &K00FF00grün && Co', x).c, 'Fett grün & Co')
  })
  it('gerade Seiten und erste Seite können eigene Zeilen haben', () => {
    const hf = { oddFooter: '&C&P', evenFooter: '&C-&P-', firstFooter: '&Cerste', differentOddEven: true, differentFirst: true }
    const y = { pages: 4, file: 'a', sheet: 'b', now: x.now, lang: 'de' as const }
    assert.equal(bandsFor(hf, 1, y, 1, true).foot.c, 'erste'); assert.equal(bandsFor(hf, 2, y, 1, false).foot.c, '-2-'); assert.equal(bandsFor(hf, 3, y, 1, false).foot.c, '3')
  })
  it('die erste Seite kann bei einer anderen Zahl beginnen', () => {
    assert.equal(bandsFor({ oddFooter: '&C&P' }, 2, { pages: 4, file: 'a', sheet: 'b', now: x.now, lang: 'de' }, 10, false).foot.c, '11')
  })
})

describe('Ausgabe', () => {
  const table = (): Table => {
    const t = emptyTable('Blatt1', 'de'), s = t.sheets[0] as Sheet
    for (let r = 0; r < 60; r++) { s.cells[`A${r + 1}`] = { v: `Zeile ${r + 1}` }; s.cells[`B${r + 1}`] = { v: r * 1.5 } }
    s.cells.A1 = { v: 'Name', s: { b: true } }
    return t
  }
  const job = (t: Table, o: Partial<Setup> = {}) => ({ table: t, sheets: [{ sheet: t.sheets[0], vals: compute(t)[t.sheets[0].id], setup: setup(o) }], file: 'x.dmtable', now: new Date(2026, 11, 21), lang: 'de' as const, measure: est })
  it('benutzter Bereich', () => {
    const t = table(), j = job(t).sheets[0]
    assert.deepEqual(usedArea(j), [0, 0, 59, 1])
    assert.equal(usedArea({ ...j, sheet: { ...j.sheet, cells: {} }, vals: new Map() }), null)
  })
  it('60 Zeilen ergeben zwei Seiten, Drucktitel stehen auf der zweiten', () => {
    const t = table(); t.sheets[0].print = { rows: [0, 0] }
    const b = buildPages(job(t))
    assert.equal(b.count, 2)
    assert.ok(!b.pages[0].includes('Zeile 60') && b.pages[1].includes('Zeile 60'))
    assert.ok(b.pages[1].includes('>Name<') && b.pages[0].includes('>Name<'))
    assert.ok(b.css.includes('@page p-a4-h{size:210mm 297mm;margin:0}'))
  })
  it('leeres Blatt ergibt keine Seiten', () => {
    const t = emptyTable('Leer', 'de')
    assert.equal(buildPages(job(t)).count, 0)
  })
  it('Auswahl druckt nur den Bereich', () => {
    const t = table(), j = job(t); j.sheets[0] = { ...j.sheets[0], box: { r1: 2, c1: 0, r2: 4, c2: 0 } } as typeof j.sheets[0]
    const b = buildPages(j)
    assert.equal(b.count, 1); assert.ok(b.pages[0].includes('Zeile 3') && !b.pages[0].includes('Zeile 6') && !b.pages[0].includes('Zeile 2<'))
  })
  it('Seitenzahl in der Fußzeile und Zahl der Seiten über mehrere Blätter', () => {
    const t = table(); t.sheets.push({ id: 'zz', name: 'Zwei', cells: { A1: { v: 'x' } } })
    const setupF = { hf: { oddFooter: '&CSeite &P von &N' } }
    const v = compute(t)
    const b = buildPages({ table: t, sheets: t.sheets.map(sh => ({ sheet: sh, vals: v[sh.id], setup: setup(setupF) })), file: 'x', now: new Date(), lang: 'de', measure: est })
    assert.equal(b.count, 3)
    assert.ok(b.pages[0].includes('Seite 1 von 3') && b.pages[2].includes('Seite 3 von 3'))
  })
  it('Text und Zellinhalt werden maskiert', () => {
    const t = emptyTable('B', 'de'); t.sheets[0].cells.A1 = { v: '<b>&"x' }
    assert.ok(buildPages(job(t)).pages[0].includes('&lt;b&gt;&amp;&quot;x'))
  })
  it('Querformat und Papier landen im Seitenstil', () => {
    const t = table(), b = buildPages(job(t, { land: true, paper: 'a3' }))
    assert.ok(b.css.includes('@page p-a3-l{size:420mm 297mm;margin:0}')); assert.equal(Math.round(b.sizes[0].w / 96 * 25.4), 420)
  })
  it('ausgeblendete Zeilen und gefilterte Zeilen erscheinen nicht', () => {
    const t = table(); t.sheets[0].hidden = { row: [[1, 1]] }
    const j = job(t); (j.sheets[0] as { off?: Set<number> }).off = new Set([2])
    const b = buildPages(j)
    assert.ok(!b.pages[0].includes('Zeile 2<') && !b.pages[0].includes('Zeile 3<') && b.pages[0].includes('Zeile 4<'))
  })
  it('style-Angaben enthalten keine doppelten Anführungszeichen', () => {
    const t = table(); t.sheets[0].cells.A1 = { v: 'x', s: { ff: 'Cambria' } } as never
    for (const pg of buildPages(job(t)).pages) for (const m of pg.matchAll(/style="([^"]*)"/g)) assert.ok(!/Segoe UI"/.test(m[1]))
    assert.ok(/<div class="t" style="[^"]*font:[^"]*sans-serif;color:/.test(buildPages(job(table())).pages[0]))
  })
  it('das unverkleinerte Blatt bleibt in seinem Kasten: Sonst druckt der Browser alle Seiten kleiner oder lässt Zeilen weg', () => {
    const t = table(); for (let c = 3; c < 24; c++) t.sheets[0].cells[keyOf(0, c)] = { v: 'x' }
    const b = buildPages(job(t, { land: true, scale: { k: 'fit', w: 1, h: 0 } })), [w, scale] = [/class="sheet" style="[^"]*width:(\d+)px/, /scale\(([\d.]+)\)/].map(r => Number(r.exec(b.pages[0])![1]))
    assert.ok(w > b.sizes[0].w && w * scale <= b.sizes[0].w)
    assert.match(b.css, /\.body\{[^}]*overflow:hidden;contain:strict\}/)
  })
  it('planOf ohne Zellen', () => {
    const t = emptyTable('E', 'de'), j = job(t).sheets[0]
    assert.equal(planOf(j, est).plan.pages.length, 0)
  })
})
// [/feature:officeprint]
