// Namen, Tabellenbereiche und Matrixformeln: im Editor, gemeinsam und aus Excel hin und zurück. Alle Daten sind erfunden.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { compute } from '../src/office/compute.ts'
import { isError, type Value } from '../src/office/formula.ts'
import { exportXlsx, importSheet, type Imported } from '../src/office/xlsx/index.ts'
import { LIMITS, whyText } from '../src/office/xlsx/notes.ts'
import { nameBook, readFormula } from '../src/office/xlsx/formulas.ts'
import { makeZip, openZip } from '../src/office/xlsx/zip.ts'
import { apply, type Cell, invert, type Op, readTable, type Table, transform, writeTable } from '../src/office/table.ts'
import { rebase } from '../src/office/collab.ts'
import { continueOps } from '../src/office/rows.ts'

const out = (v: Value | undefined) => isError(v) ? v.err : v
const at = (t: Table, k: string, n = 0) => out(compute(t)[t.sheets[n].id].get(k))
const put = (k: string, v: Cell['v'] | string): Op => ({ t: 'val', s: 'a', c: { [k]: typeof v === 'string' && v[0] === '=' ? { f: v.slice(1) } : { v } } })
const list = (): Table => ({ format: 'dmtable', version: 1, lang: 'de', names: { Posten: { f: 'Liste!$A$1:$C$3', cols: ['Was', 'Menge', 'Preis'] }, MwSt: { f: '0.19' }, Preise: { f: 'Liste!$C$2:$C$3' } }, sheets: [
  { id: 'a', name: 'Liste', cells: { A1: { v: 'Was' }, B1: { v: 'Menge' }, C1: { v: 'Preis' }, A2: { v: 'Nagel' }, B2: { v: 2 }, C2: { v: 10 }, A3: { v: 'Brett' }, B3: { v: 3 }, C3: { v: 5 }, D2: { f: 'Posten[@Menge]*Posten[@Preis]' } } },
  { id: 'b', name: 'Summe', cells: { A1: { f: 'SUM(Posten[Preis])' }, A2: { f: 'SUMPRODUCT(Posten[Menge],Posten[Preis])*(1+MwSt)' }, A3: { f: 'SUM(Preise)' }, A4: { f: 'ROWS(Posten[#All])' }, A5: { f: 'Posten[#Headers]' }, A6: { v: 'unten' } } } ] })

describe('Namen und Tabellenbereiche', () => {
  it('rechnen und wachsen mit', () => {
    let t = list()
    assert.deepEqual(['A1', 'A2', 'A3', 'A4'].map(k => at(t, k, 1)), [15, 35 * 1.19, 15, 3]); assert.equal(at(t, 'D2'), 20)
    // Zeile darunter angefügt: gehört dazu, ein fester Name bleibt bei seinen Zellen
    t = apply(apply(t, put('A4', 'Leim')), put('C4', 7)); assert.deepEqual([at(t, 'A1', 1), at(t, 'A3', 1), at(t, 'A4', 1)], [22, 15, 4])
    t = apply(t, put('D4', '=Posten[@Preis]*2')); assert.equal(at(t, 'D4'), 14)
    // Eine Summe darunter gehört nicht dazu
    t = apply(t, put('C5', '=SUM(Posten[Preis])')); assert.equal(at(t, 'C5'), 22); assert.equal(at(t, 'A4', 1), 4)
  })
  it('Zeilen und Spalten einfügen und löschen, Blatt umbenennen, zurück', () => {
    const t = list()
    for (const [op, a1, f] of [[{ t: 'ins', s: 'a', axis: 'row', at: 2, n: 1 }, 15, 'Liste!$A$1:$C$4'], [{ t: 'del', s: 'a', axis: 'row', at: 1, n: 1 }, 5, 'Liste!$A$1:$C$2'], [{ t: 'ins', s: 'a', axis: 'col', at: 2, n: 1 }, 15, 'Liste!$A$1:$D$3'], [{ t: 'del', s: 'a', axis: 'col', at: 1, n: 1 }, 15, 'Liste!$A$1:$B$3'], [{ t: 'renSheet', s: 'a', name: 'Mein Lager' }, 15, "'Mein Lager'!$A$1:$C$3"]] as [Op, number, string][]) {
      const x = apply(t, op); assert.equal(at(x, 'A1', 1), a1, JSON.stringify(op)); assert.equal(x.names!.Posten.f, f)
      assert.deepEqual(invert(t, op).reduce(apply, x).names, t.names); assert.equal(at(invert(t, op).reduce(apply, x), 'A2', 1), 35 * 1.19)
    }
    assert.equal(at(apply(t, { t: 'del', s: 'a', axis: 'col', at: 2, n: 1 }), 'A1', 1), '#REF!')
  })
  it('anlegen, ändern und löschen lässt sich zurücknehmen und gemeinsam bearbeiten', () => {
    const t = list(), op: Op = { t: 'name', c: { Rabatt: { f: 'Liste!$C$3' }, MwSt: null } }, x = apply(t, op)
    assert.equal(at(apply(x, { t: 'val', s: 'b', c: { B1: { f: 'rabatt*2' } } }), 'B1', 1), 10); assert.equal(at(x, 'A2', 1), '#NAME?'); assert.deepEqual(invert(t, op).reduce(apply, x), t)
    const ins: Op = { t: 'ins', s: 'a', axis: 'row', at: 0, n: 2 }
    assert.deepEqual((transform(op, ins, 'Liste') as typeof op).c, { Rabatt: { f: 'Liste!$C$5' }, MwSt: null })
    const r = rebase(t, [[op]], ins), both = r.groups.flat().reduce(apply, apply(t, ins)), other = r.theirs.reduce(apply, apply(t, op))
    assert.deepEqual(both.names, other.names); assert.equal(both.names!.Rabatt.f, 'Liste!$C$5')
  })
  it('Speichern lässt nur Gültiges zu, Überlaufwerte stehen nie in der Datei', () => {
    const t = apply(list(), { t: 'val', s: 'b', c: { D1: { f: 'SEQUENCE(3)' } } }), text = writeTable(t)
    assert.deepEqual(readTable(text, 'x').names, t.names); assert.deepEqual(Object.keys(JSON.parse(text).sheets[1].cells).filter(k => k[0] === 'D'), ['D1'])
    const bad = { ...t, names: { A: { f: 5 }, B: { f: '1', cols: 'x' }, __proto__x: 1 } }; assert.deepEqual(readTable(JSON.stringify(bad), 'x').names, { B: { f: '1' } })
  })
  it('eine neue Zeile unter dem Bereich übernimmt Formeln und Aussehen', () => {
    let t = apply(apply(list(), put('D1', 'Summe')), put('D3', '=Posten[@Menge]*Posten[@Preis]'))
    t = { ...t, names: { ...t.names, Posten: { f: 'Liste!$A$1:$D$3', cols: ['Was', 'Menge', 'Preis', 'Summe'] } } }
    t.sheets[0].cells.C3 = { v: 5, s: { b: true } }
    const add = (k: string, v: string | number, col: number, row = 3, x = t) => { const o = [put(k, v)]; return [...o, ...continueOps(x, 'a', row, col, o)] }
    const x = add('A4', 'Leim', 0).reduce(apply, t); assert.equal(x.sheets[0].cells.D4.f, 'Posten[@Menge]*Posten[@Preis]'); assert.deepEqual(x.sheets[0].cells.C4, { s: { b: true } }); assert.equal(at(apply(apply(x, put('B4', 2)), put('C4', 3)), 'D4'), 6)
    // Anteil an der ganzen Spalte ist keine Summenzeile
    const part = apply(apply(t, put('D2', '=C2/SUM(Posten[Preis])+0*Posten[@Menge]')), put('D3', '=C3/SUM(Posten[Preis])+0*Posten[@Menge]')), y = apply(add('A4', 'Leim', 0, 3, part).reduce(apply, part), put('C4', 5)); assert.deepEqual([at(y, 'D4'), at(y, 'A1', 1)], [0.25, 20])
    assert.equal(add('B4', 'x', 1, 3, x).length, 1) // steht schon etwas in der Zeile
    for (const l of [add('A4', 'Summe', 0), add('C4', '=SUM(C2:C3)', 2), add('A5', 'x', 0, 4), add('E4', 1, 4), add('A2', 'x', 0, 1)]) assert.equal(l.length, 1)
    const mixed = apply(t, put('D3', '=1+1')); assert.ok(!add('A4', 'Leim', 0, 3, mixed).some(o => o.t === 'val' && 'D4' in o.c))
  })
  it('Namen, die aufeinander verweisen, enden als Fehler', () => {
    const t = { ...list(), names: { Eins: { f: 'Zwei+1' }, Zwei: { f: 'Eins+1' } } }
    assert.match(String(at(apply(t, put('E1', '=Eins')), 'E1')), /^#/)
  })
})

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (...l: [string, string, string?][]) => `<Relationships>${l.map(([t, to, mode], i) => `<Relationship Id="r${i + 1}" Type="${R}/${t}" Target="${to}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
type Def = [f: string | null, v?: string | number | boolean, attrs?: string, cell?: string]
/** Excel-Datei aus Formeln mit gespeicherten Ergebnissen. tables: je Blatt [Name, Bereich, Spalten, Angaben] */
const file = (sheets: Record<string, Def>[], o: { names?: string; tables?: [number, string, string, string[], string?][]; link?: string } = {}) => {
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), tables = o.tables ?? []
  return makeZip([
    ['_rels/.rels', rels(['officeDocument', 'xl/workbook.xml'])],
    ['xl/workbook.xml', `<workbook xmlns:r="${R}"><sheets>${sheets.map((_, i) => `<sheet name="S${i + 1}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets>${o.link ? `<externalReferences><externalReference r:id="r${sheets.length + 1}"/></externalReferences>` : ''}<definedNames>${o.names ?? ''}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels(...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`] as [string, string]), ...(o.link ? [['externalLink', 'externalLinks/externalLink1.xml'] as [string, string]] : []))],
    ...(o.link ? [['xl/externalLinks/externalLink1.xml', '<externalLink/>'], ['xl/externalLinks/_rels/externalLink1.xml.rels', rels(['externalLinkPath', o.link, 'External'])]] as [string, string][] : []),
    ...sheets.flatMap((cells, i): [string, string][] => {
      const rows = new Map<number, string[]>()
      for (const [k, [f, v, a = '', c = '']] of Object.entries(cells)) { const r = Number(/\d+/.exec(k)![0]), l = rows.get(r) ?? []; l.push(`<c r="${k}"${c}${typeof v === 'string' ? ' t="str"' : typeof v === 'boolean' ? ' t="b"' : ''}>${f != null ? `<f${a}>${esc(f)}</f>` : ''}${v !== undefined ? `<v>${esc(String(typeof v === 'boolean' ? Number(v) : v))}</v>` : ''}</c>`); rows.set(r, l) }
      const own = tables.map((t, n) => [t, n + 1] as const).filter(([t]) => t[0] === i)
      return [[`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><sheetData>${[...rows].sort((a, b) => a[0] - b[0]).map(([r, l]) => `<row r="${r}">${l.join('')}</row>`).join('')}</sheetData></worksheet>`], ...(own.length ? [[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels(...own.map(([, n]) => ['table', `../tables/table${n}.xml`] as [string, string]))] as [string, string]] : [])]
    }),
    ...tables.map(([, name, ref, cols, a = ''], n) => [`xl/tables/table${n + 1}.xml`, `<table name="${name}" displayName="${name}" ref="${ref}"${a}><tableColumns>${cols.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c)}"/>`).join('')}</tableColumns></table>`] as [string, string]),
  ])
}
const open = async (...a: Parameters<typeof file>) => importSheet('a.xlsx', await file(...a), 'de')
const f = (x: Imported, k: string, n = 0) => x.table.sheets[n].cells[k]?.f
const name = (n: string, v: string, a = '') => `<definedName name="${n}"${a}>${v}</definedName>`
const why = (x: Imported) => x.notes.filter(n => n.why).map(n => [n.k, n.n, whyText(n.why!, 'de')])

describe('Excel: Namen und Tabellenbereiche', () => {
  it('Namen: Bezug, fester Wert, je Blatt, relativ, auf andere Datei', async () => {
    const x = await open([{ A1: [null, 4], A2: [null, 6], B1: ['SUM(Werte)*MwSt', 1.9], B2: ['Links+1', 7], B3: ['Satz', 1], B4: ['Fern', 5], B5: ['Nix', 5], B6: ['S2!Satz', 2] }, { A1: ['Satz', 2] }], { names: name('Werte', 'S1!$A$1:$A$2') + name('MwSt', '0.19') + name('Links', '!XFD1') + name('Satz', '1', ' localSheetId="0"') + name('Satz', '2', ' localSheetId="1"') + name('Fern', '[1]Tab!$A$1') + name('_xlnm.Print_Area', 'S1!$A$1'), link: 'file:///C:/Daten/Preise%202026.xlsx' })
    assert.equal(f(x, 'B1'), 'SUM(Werte)*MwSt'); assert.equal(at(x.table, 'B1'), 1.9); assert.deepEqual(['B3', 'B6'].map(k => at(x.table, k)), [1, 2]); assert.equal(at(x.table, 'A1', 1), 2)
// [feature:xlsxkeep]
    assert.deepEqual(why(x).filter(w => w[0] === 'external'), []); assert.ok(why(x).some(w => w[2] === 'Unbekannter Name Nix')); assert.ok(!('_xlnm.Print_Area' in x.table.names!))
// [feature:xlsxkeep:else]
//     assert.deepEqual(why(x).filter(w => w[0] === 'external'), [['external', 1, 'Verweis auf Preise 2026.xlsx']]); assert.ok(why(x).some(w => w[2] === 'Unbekannter Name Nix')); assert.ok(!('_xlnm.Print_Area' in x.table.names!))
// [/feature:xlsxkeep]
  })
  it('strukturierte Verweise samt Zeile anfügen', async () => {
    const x = await open([{ A1: [null, 'Ort'], B1: [null, 'Umsatz €'], A2: [null, 'Köln'], B2: [null, 10], A3: [null, 'Bonn'], B3: [null, 30], C2: ['Kunden[[#This Row],[Umsatz €]]*2', 20], C3: ['Kunden[[#This Row],[Umsatz €]]*2', 60], E1: ['SUM(Kunden[Umsatz €])', 40], E2: ['INDEX(Kunden[Ort],MATCH(30,Kunden[Umsatz €],0))', 'Bonn'], E3: ['COUNTA(Kunden[[#All],[Ort]])', 3], E4: ['VLOOKUP("Köln",Kunden[],2,0)', 10], E5: ['Kunden[[#Headers],[Umsatz €]]', 'Umsatz €'], E6: ['SUM(Kunden[[#Data],[Ort]:[Umsatz €]])', 40] }], { tables: [[0, 'Kunden', 'A1:B3', ['Ort', 'Umsatz €']]] })
// [feature:xlsxkeep]
    assert.deepEqual(x.notes.map(n => n.k), []); assert.equal(f(x, 'C2'), 'Kunden[@[Umsatz €]]*2')
// [feature:xlsxkeep:else]
//     assert.deepEqual(x.notes.map(n => n.k), ['ranges']); assert.equal(f(x, 'C2'), 'Kunden[@[Umsatz €]]*2')
// [/feature:xlsxkeep]
    const s = x.table.sheets[0].id, t = apply(x.table, { t: 'val', s, c: { A4: { v: 'Ulm' }, B4: { v: 5 } } })
    assert.deepEqual(['E1', 'E3'].map(k => at(t, k)), [45, 4])
  })
  it('steht in Excel etwas direkt darunter, wächst der Bereich nicht', async () => {
    const x = await open([{ A1: [null, 'Zahl'], A2: [null, 1], A3: [null, 2], A4: [null, 99], C1: ['SUM(T[Zahl])', 3] }], { tables: [[0, 'T', 'A1:A3', ['Zahl']]] })
    assert.equal(at(x.table, 'C1'), 3); assert.equal(x.table.names!.T.fix, true); assert.equal(f(x, 'C1'), 'SUM(T[Zahl])')
  })
  it('hin und zurück: Namen und Tabellenbereiche bleiben, die Datei nennt sie wie Excel', async () => {
    const x = await open([{ A1: [null, 'Ort'], B1: [null, 'Menge'], A2: [null, 'Köln'], B2: [null, 10], A3: [null, 'Summe'], B3: ['SUBTOTAL(109,T[Menge])', 10], D2: ['T[[#This Row],[Menge]]*Faktor', 30], D3: ['T[[#Totals],[Menge]]', 10] }], { names: name('Faktor', '3'), tables: [[0, 'T', 'A1:B3', ['Ort', 'Menge'], ' totalsRowCount="1"']] })
    assert.equal(at(x.table, 'D3'), 10)
    const o = await exportXlsx(x.table), z = openZip(o.data, LIMITS), part = async (n: string) => new TextDecoder().decode((await z.read(n))!), y = await importSheet('a.xlsx', o.data, 'de')
    assert.deepEqual(o.notes, []); assert.deepEqual(y.table.names, x.table.names); assert.deepEqual(y.table.sheets[0].cells, x.table.sheets[0].cells)
    assert.match(await part('xl/worksheets/sheet1.xml'), /<f>T\[\[#This Row\],\[Menge\]\]\*Faktor<\/f>/); assert.match(await part('xl/worksheets/sheet1.xml'), /<\/sheetData><tableParts count="1"><tablePart r:id="rIdT1"\/><\/tableParts><\/worksheet>/)
    assert.match(await part('xl/tables/table1.xml'), /ref="A1:B3" totalsRowCount="1"><tableColumns count="2"><tableColumn id="1" name="Ort" totalsRowLabel="Summe"\/>/); assert.match(await part('[Content_Types].xml'), /tables\/table1\.xml/); assert.match(await part('xl/workbook.xml'), /<definedName name="Faktor">3<\/definedName>/)
  })
  it('Ergebniszeile: Tabelle nennt Funktion oder Formel jeder Summe, der Filter endet darüber', async () => {
    const x = await open([{ A1: [null, 'Ort'], B1: [null, 'Menge'], C1: [null, 'Preis'], A2: [null, 'Köln'], B2: [null, 10], C2: [null, 4], A3: [null, 'Summe'], B3: ['SUBTOTAL(109,T[Menge])', 10], C3: ['SUM(T[Preis])*2', 8] }], { tables: [[0, 'T', 'A1:C3', ['Ort', 'Menge', 'Preis'], ' totalsRowCount="1"']] })
    x.table.sheets[0].filter = { r: 0, c1: 0, c2: 2, r2: 2 } as never
    const o = await exportXlsx(x.table), z = openZip(o.data, LIMITS), tab = new TextDecoder().decode((await z.read('xl/tables/table1.xml'))!)
    assert.match(tab, /name="Ort" totalsRowLabel="Summe"\/>/); assert.match(tab, /name="Menge" totalsRowFunction="sum"\/>/)
    assert.match(tab, /name="Preis" totalsRowFunction="custom"><totalsRowFormula>SUM\(T\[Preis\]\)\*2<\/totalsRowFormula><\/tableColumn>/)
    assert.match(tab, /<autoFilter ref="A1:C2"/)
    const y = await importSheet('a.xlsx', o.data, 'de'); assert.equal(f(y, 'C3'), f(x, 'C3')); assert.equal(at(y.table, 'B3'), 10)
  })
  it('Ergebniszeile mit fester Zahl oder WAHR: Zelle und Tabelle nennen den Wert als Formel', async () => {
    const x = await open([{ A1: [null, 'Ort'], B1: [null, 'Menge'], C1: [null, 'Ok'], A2: [null, 'Köln'], B2: [null, 10], C2: [null, 1], A3: [null, 'Summe'], B3: ['SUBTOTAL(109,T[Menge])', 10] }], { tables: [[0, 'T', 'A1:C3', ['Ort', 'Menge', 'Ok'], ' totalsRowCount="1"']] })
    x.table.sheets[0].cells.B3 = { v: 4711 }; x.table.sheets[0].cells.C3 = { v: true }
    const o = await exportXlsx(x.table), z = openZip(o.data, LIMITS), part = async (n: string) => new TextDecoder().decode((await z.read(n))!), sheet = await part('xl/worksheets/sheet1.xml'), tab = await part('xl/tables/table1.xml')
    assert.match(sheet, /<c r="B3"[^>]*><f>4711<\/f><v>4711<\/v><\/c>/); assert.match(sheet, /<c r="C3"[^>]* t="b"><f>TRUE<\/f><v>1<\/v><\/c>/); assert.match(sheet, /<c r="B2"[^>]*><v>10<\/v>/)
    assert.match(tab, /name="Menge" totalsRowFunction="custom"><totalsRowFormula>4711<\/totalsRowFormula>/); assert.match(tab, /<totalsRowFormula>TRUE<\/totalsRowFormula>/)
    assert.equal(at((await importSheet('a.xlsx', o.data, 'de')).table, 'B3'), 4711)
  })
  it('gleiche Formel in allen Zeilen einer Spalte nennt die Tabelle als Formel der Spalte', async () => {
    const x = await open([{ A1: [null, 'Menge'], B1: [null, 'Doppelt'], C1: [null, 'Gemischt'], D1: [null, 'Relativ'], E1: [null, 'Fest'], A2: [null, 10], B2: ['T[[#This Row],[Menge]]*2', 20], C2: ['T[[#This Row],[Menge]]*2', 20], D2: ['A2*2', 20], E2: [null, 1], A3: [null, 5], B3: ['T[[#This Row],[Menge]]*2', 10], C3: [null, 7], D3: ['A3*2', 10], E3: [null, 1], A4: [null, 'Summe'], B4: ['SUM(T[Doppelt])*2', 60] }], { tables: [[0, 'T', 'A1:E4', ['Menge', 'Doppelt', 'Gemischt', 'Relativ', 'Fest'], ' totalsRowCount="1"']] })
    const o = await exportXlsx(x.table), z = openZip(o.data, LIMITS), tab = new TextDecoder().decode((await z.read('xl/tables/table1.xml'))!)
    // Reihenfolge ist vorgeschrieben: Formel der Spalte vor Formel der Ergebniszeile
    assert.match(tab, /name="Doppelt" totalsRowFunction="custom"><calculatedColumnFormula>T\[\[#This Row\],\[Menge\]\]\*2<\/calculatedColumnFormula><totalsRowFormula>SUM\(T\[Doppelt\]\)\*2<\/totalsRowFormula><\/tableColumn>/)
    assert.equal(tab.match(/<calculatedColumnFormula>/g)!.length, 1)
    assert.deepEqual((await importSheet('a.xlsx', o.data, 'de')).table.sheets[0].cells, x.table.sheets[0].cells)
    // ohne Ergebniszeile, mit einer einzigen Zeile
    const y = await open([{ A1: [null, 'Menge'], B1: [null, 'Doppelt'], C1: [null, 'Relativ'], A2: [null, 10], B2: ['T[[#This Row],[Menge]]*2', 20], C2: ['A2*2', 20] }], { tables: [[0, 'T', 'A1:C2', ['Menge', 'Doppelt', 'Relativ']]] })
    const two = new TextDecoder().decode((await openZip((await exportXlsx(y.table)).data, LIMITS).read('xl/tables/table1.xml'))!)
    assert.match(two, /name="Doppelt"><calculatedColumnFormula>/); assert.match(two, /name="Relativ"\/>/)
    // eine Matrixformel gilt nur für ihre Zelle
    const m = structuredClone(y.table); m.sheets[0].cells.B2 = { f: 'SUM(T[Menge]*2)' }
    assert.doesNotMatch(new TextDecoder().decode((await openZip((await exportXlsx(m)).data, LIMITS).read('xl/tables/table1.xml'))!), /calculatedColumnFormula/)
  })
  it('umbenannte Überschrift gilt beim Schreiben; was Excel als Tabelle nicht zulässt, wird zu gewöhnlichen Bezügen', async () => {
    const t = list(); t.sheets[0].cells.C1 = { v: 'Netto' }
    const one = openZip((await exportXlsx(t)).data, LIMITS), xml = async (z: typeof one, n: string) => new TextDecoder().decode((await z.read(n))!)
    assert.match(await xml(one, 'xl/worksheets/sheet2.xml'), /SUM\(Posten\[Netto\]\)/)
    t.sheets[0].cells.C1 = { v: 2026 }
    const two = openZip((await exportXlsx(t)).data, LIMITS); assert.match(await xml(two, 'xl/worksheets/sheet2.xml'), /SUM\(Liste!\$C\$2:\$C\$3\)/); assert.ok(!two.has('xl/tables/table1.xml'))
  })
  it('Tabellenbereich, Überlauf, Kommentar und Ausgeblendetes auf einem Blatt', async () => {
    const t = list(), s = t.sheets[0]
    s.comments = { A2: { id: 'abcd1', by: 'Anna', at: '2026-12-01T10:00:00.000Z', t: 'Prüfen' } }; s.hidden = { row: [[1, 1]] }
    s.cells.F1 = { f: 'SUBTOTAL(109,Posten[Preis])' }; s.cells.F2 = { f: 'SUBTOTAL(9,Posten[Preis])' }; s.cells.F3 = { f: 'AGGREGATE(9,5,Posten[Preis])' }; s.cells.F4 = { f: 'AGGREGATE(9,4,Posten[Preis])' }; s.cells.H1 = { f: 'SEQUENCE(2)' }
    assert.deepEqual(['F1', 'F2', 'F3', 'F4'].map(k => at(t, k)), [5, 15, 5, 15])
    const o = await exportXlsx(t), z = openZip(o.data, LIMITS), xml = async (n: string) => new TextDecoder().decode((await z.read(n))!), sheet = await xml('xl/worksheets/sheet1.xml'), rel = await xml('xl/worksheets/_rels/sheet1.xml.rels'), book = await xml('xl/_rels/workbook.xml.rels')
    for (const x of [rel, book]) { const ids = [...x.matchAll(/ Id="([^"]+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length) }
    for (const m of sheet.matchAll(/r:id="([^"]+)"/g)) assert.ok(rel.includes(`Id="${m[1]}"`), m[1])
    assert.match(sheet, /<legacyDrawing r:id="rId2"\/><tableParts count="1">/); assert.match(book, /metadata\.xml/); assert.match(book, /person\.xml/)
    const y = await importSheet('a.xlsx', o.data, 'de'); assert.ok(!y.notes.some(n => n.k === 'differs' || n.k === 'formula')); assert.equal(Object.keys(y.table.sheets[0].comments!).length, 1); assert.equal(at(y.table, 'F1'), 5); assert.deepEqual(y.table.names!.Posten, { ...t.names!.Posten })
  })
  it('Filter eines Tabellenbereichs steht in der Datei am Bereich, nicht am Blatt', async () => {
    const t = list(); t.sheets[0].filter = { r: 0, r2: 2, c1: 0, c2: 2, hide: { 0: ['sNagel'] } }
    const z = openZip((await exportXlsx(t)).data, LIMITS), xml = async (n: string) => new TextDecoder().decode((await z.read(n))!)
    assert.doesNotMatch(await xml('xl/worksheets/sheet1.xml'), /autoFilter/); assert.match(await xml('xl/tables/table1.xml'), /<autoFilter ref="A1:C3"><filterColumn/); assert.doesNotMatch(await xml('xl/workbook.xml'), /_FilterDatabase/)
  })
})

describe('Excel: feste Bezüge auf einen ganzen Tabellenbereich', () => {
  it('wachsen mit ihm, alle anderen bleiben', async () => {
    const x = await open([{ A1: [null, 'Was'], B1: [null, 'Netto'], A2: [null, 'a'], B2: [null, 1], A3: [null, 'b'], B3: [null, 2] }, { A1: ['SUM(Betrag)', 3], A2: ['VLOOKUP("b",S1!$A$2:$B$3,2,0)', 2], A3: ['SUM(S1!B2:B3)', 3], A4: ['SUM(S1!$B$2:$B$2)', 1], A5: ['SUM(S1!$B$1:$B$3)', 3], A6: ['SUM(S1!$B$2:OFFSET(S1!$B$2,1,0))', 3] }], { tables: [[0, 'Posten', 'A1:B3', ['Was', 'Netto']]], names: name('Betrag', 'S1!$B$2:$B$3') })
// [feature:xlsxkeep]
    assert.deepEqual(x.notes.map(n => n.k), []); assert.equal(x.table.names!.Betrag.f, 'Posten[Netto]')
// [feature:xlsxkeep:else]
//     assert.deepEqual(x.notes.map(n => n.k), ['ranges']); assert.equal(x.table.names!.Betrag.f, 'Posten[Netto]')
// [/feature:xlsxkeep]
    assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'A5'].map(k => f(x, k, 1)), ['SUM(Betrag)', 'VLOOKUP("b",Posten[],2,0)', 'SUM(S1!B2:B3)', 'SUM(S1!$B$2:$B$2)', 'SUM(S1!$B$1:$B$3)'])
    const s = x.table.sheets[0].id, t = apply(x.table, { t: 'val', s, c: { A4: { v: 'c' }, B4: { v: 4 } } }); assert.deepEqual(['A1', 'A2'].map(k => at(t, k, 1)), [7, 2])
    const z = openZip((await exportXlsx(t)).data, LIMITS); assert.match(new TextDecoder().decode((await z.read('xl/workbook.xml'))!), /<definedName name="Betrag">Posten\[Netto\]</)
    const y = await importSheet('a.xlsx', (await exportXlsx(t)).data, 'de'); assert.equal(at(y.table, 'A1', 1), 7)
  })
})

describe('Excel: Matrixformeln', () => {
  it('ein Ergebnis, mehrere Zellen, dynamisch; zurück als Matrixformel', async () => {
    const x = await open([{ A1: [null, 1], A2: [null, 2], A3: [null, 2], B1: ['SUM(A1:A3*A1:A3)', 9, ' t="array" ref="B1"'], C1: ['A1:A3*10', 10, ' t="array" ref="C1:C3"'], C2: [null, 20], C3: [null, 20], D1: ['_xlfn.UNIQUE(A1:A3)', 1, ' t="array" ref="D1:D2"', ' cm="1"'], D2: [null, 2], E1: ['A1:A3+1', 2, ' t="array" ref="E1"'], F2: ['A1:A3*2', 4], G1: ['SUM(_xlfn.ANCHORARRAY(D1))', 3] }])
    assert.deepEqual(x.notes, []); assert.deepEqual(['B1', 'C1', 'D1', 'E1', 'F2', 'G1'].map(k => f(x, k)), ['SUM(A1:A3*A1:A3)', 'A1:A3*10', 'UNIQUE(A1:A3)', 'INDEX(A1:A3+1,1,1)', '@A1:A3*2', 'SUM(D1#)'])
    assert.deepEqual(['B1', 'C3', 'D2', 'E1', 'F2', 'G1'].map(k => at(x.table, k)), [9, 20, 2, 2, 4, 3]); assert.equal(x.table.sheets[0].cells.C2, undefined)
    const o = await exportXlsx(x.table), s = new TextDecoder().decode((await openZip(o.data, LIMITS).read('xl/worksheets/sheet1.xml'))!)
    assert.match(s, /<c r="C1" cm="1"><f t="array" ref="C1:C3">A1:A3\*10<\/f><v>10<\/v>/); assert.match(s, /<c r="C2"><v>20<\/v><\/c>/); assert.match(s, /<c r="F2"><f>A1:A3\*2<\/f>/); assert.match(s, /_xlfn\.UNIQUE/); assert.match(s, /ANCHORARRAY\(D1\)/)
    const y = await importSheet('a.xlsx', o.data, 'de'); assert.deepEqual(y.notes, []); assert.deepEqual(y.table.sheets[0].cells, x.table.sheets[0].cells)
  })
  it('liefert die Matrixformel andere Werte oder einen anderen Bereich, bleiben alle Werte fest', async () => {
    const x = await open([{ A1: [null, 1], A2: [null, 2], C1: ['A1:A2*10', 10, ' t="array" ref="C1:C3"'], C2: [null, 20], C3: [null, 'x'] }])
    assert.deepEqual(['C1', 'C2', 'C3'].map(k => x.table.sheets[0].cells[k]?.v), [10, 20, 'x']); assert.equal(x.table.sheets[0].cells.C1.x, '{A1:A2*10}')
  })
})

describe('Excel: Nachrechnen', () => {
  it('was auch nur mittelbar von heute abhängt, bleibt eine Formel', async () => {
    const x = await open([{ A1: ['TODAY()', 40000], A2: [null, 30000], B1: ['DATEDIF(A2,A1,"Y")', 27], B2: ['IF(B1>=18,"alt","jung")', 'anders'], B3: ['COUNTIF(B1:B2,"alt")', 0], B4: ['INDIRECT("B"&3)+1', 1], B5: ['Heute-A2', 5], B6: ['A2+1', 7] }], { names: name('Heute', 'TODAY()') })
    for (const k of ['A1', 'B1', 'B2', 'B3', 'B4', 'B5']) assert.ok(f(x, k), k)
    assert.deepEqual(x.notes.map(n => [n.k, n.cells]), [['differs', ['S1!B6']]]); assert.deepEqual(x.table.sheets[0].cells.B6, { v: 7, x: 'A2+1' })
  })
  it('wird erst ein Zweig mit TODAY gebraucht, zählt der andere als vergleichbar', async () => {
    const x = await open([{ B1: ['IF(A1="","",TODAY()-A1)', ''], B2: ['IF(A1="","leer",TODAY()-A1)', 'voll'] }])
    assert.equal(f(x, 'B1'), 'IF(A1="","",TODAY()-A1)'); assert.deepEqual(x.notes.map(n => n.cells), [['S1!B2']])
  })
  it('Alltägliches stimmt mit Excel überein', async () => {
    // Ergebnisse von Hand gerechnet
    const x = await open([{ A1: [null, 46000], A2: [null, '12'], A3: [null, 1.005], B1: ['TEXT(A1,"TT.MM.JJJJ")', '09.12.2025'], B2: ['A2*2', 24], B3: ['ROUND(A3,2)', 1.01], B4: ['WEEKNUM(A1,21)', 50], B5: ['IF(C9=0,"leer","voll")', 'leer'], B6: ['"a"="A"', true], B7: ['VLOOKUP(2.5,{1,"x";2,"y";3,"z"},2)', 'y'], B8: ['SUM(S1!A1,S1:S2!A3)', 46011.005], B9: ['10%+1', 1.1], B10: ['COUNTIF(A1:A3,">=2")', 1] }, { A3: [null, 10] }])
    assert.deepEqual(x.notes, []); assert.equal(f(x, 'B8'), "SUM(S1!A1,'S1'!A3,'S2'!A3)")
  })
  it('Gründe in beiden Sprachen, die Ausgangsformel geht wieder mit hinaus', async () => {
    const x = await open([{ A1: [null, 3], B1: ['GETPIVOTDATA("x",A1)', 5], B2: ['MeinMakro(A1)', 6], B3: ['_xlfn.BETA.DIST(A1,1,1,TRUE)', 7], B4: ['SUM(', 8], B5: ['[1]Tab!A1+1', 9] }], { link: 'Preise.xlsx' })
// [feature:xlsxkeep]
    assert.deepEqual(why(x).sort((a, b) => String(a[2]).localeCompare(String(b[2]))), [['formula', 1, 'Eigene Funktion MEINMAKRO'], ['formula', 1, 'Funktion BETA.VERT'], ['formula', 1, 'Funktion PIVOTDATENZUORDNEN'], ['formula', 1, 'Schreibweise der Formel']])
// [feature:xlsxkeep:else]
//     assert.deepEqual(why(x).sort((a, b) => String(a[2]).localeCompare(String(b[2]))), [['formula', 1, 'Eigene Funktion MEINMAKRO'], ['formula', 1, 'Funktion BETA.VERT'], ['formula', 1, 'Funktion PIVOTDATENZUORDNEN'], ['formula', 1, 'Schreibweise der Formel'], ['external', 1, 'Verweis auf Preise.xlsx']])
// [/feature:xlsxkeep]
    assert.ok(x.notes.every(n => whyText(n.why!, 'en')))
    const t = apply(x.table, { t: 'ins', s: x.table.sheets[0].id, axis: 'row', at: 0, n: 1 }); assert.equal(t.sheets[0].cells.B2.x, 'GETPIVOTDATA("x",A2)')
    const s = new TextDecoder().decode((await openZip((await exportXlsx(t)).data, LIMITS).read('xl/worksheets/sheet1.xml'))!)
// [feature:xlsxkeep]
    assert.match(s, /<f>GETPIVOTDATA\("x",A2\)<\/f><v>5<\/v>/); assert.match(s, /<f>_xlfn\.BETA\.DIST\(A2,1,1,TRUE\)<\/f>/); assert.match(s, /<c r="B3"><v>6<\/v>/); assert.match(s, /<c r="B6"><f>\[1\]Tab!A1\+1<\/f><v>9<\/v>/)
// [feature:xlsxkeep:else]
//     assert.match(s, /<f>GETPIVOTDATA\("x",A2\)<\/f><v>5<\/v>/); assert.match(s, /<f>_xlfn\.BETA\.DIST\(A2,1,1,TRUE\)<\/f>/); assert.match(s, /<c r="B3"><v>6<\/v>/); assert.match(s, /<c r="B6"><v>9<\/v>/)
// [/feature:xlsxkeep]
    assert.equal(apply(t, put('B2', 1)).sheets[0].cells.B2?.x, t.sheets[0].cells.B2.x)
    assert.equal(apply(t, { t: 'val', s: t.sheets[0].id, c: { B2: { v: 1 } } }).sheets[0].cells.B2.x, undefined)
  })
  it('bösartige Angaben: riesige Bereiche, Tiefe, Namen im Kreis', async () => {
    const x = await open([{ A1: ['1', 1, ' t="array" ref="A1:XFD1048576"'], A2: ['('.repeat(9000), 2], A3: ['Kreis', 3], A4: ['_xlfn.SEQUENCE(1000000,1000)', 4, ' t="array" ref="A4"', ' cm="1"'] }], { names: name('Kreis', 'Kreis2+1') + name('Kreis2', 'Kreis+1') })
    assert.deepEqual(['A1', 'A2', 'A3', 'A4'].map(k => x.table.sheets[0].cells[k].v), [1, 2, 3, 4])
  })
  it('„@“ nur dort, wo Excel eine einzelne Zelle meint', () => {
    const book = nameBook([{ name: 'Viele', local: null, text: 'S!$A$1:$A$9' }, { name: 'Eine', local: null, text: 'S!$A$1' }], new Map([['t', 'T']]), ['S'], () => '').book, r = (x: string) => (readFormula(x, book, { sheet: 0, row: 1, col: 1 }) as { f: string }).f
    for (const [a, b] of [['A1:A9', '@A1:A9'], ['SUM(A1:A9)', 'SUM(A1:A9)'], ['SUM(IF(A1:A9>1,B1:B9))', 'SUM(IF(@A1:A9>1,B1:B9))'], ['SUMPRODUCT((A1:A9>1)*B1:B9)', 'SUMPRODUCT((A1:A9>1)*B1:B9)'], ['Viele*Eine', '@Viele*Eine'], ['VLOOKUP(A:A,B:C,2,0)', 'VLOOKUP(@A:A,B:C,2,0)'], ['INDEX(A1:A9,2)', 'INDEX(A1:A9,2)'], ['T[[#This Row],[x]]', 'T[@x]'], ['T[x]+1', '@T[x]+1'], ['_xlfn.SINGLE(A1:A9)', '@A1:A9'], ['LOOKUP(2,1/(A1:A9>1),B1:B9)', 'LOOKUP(2,1/(A1:A9>1),B1:B9)']]) assert.equal(r(a), b)
  })
})
