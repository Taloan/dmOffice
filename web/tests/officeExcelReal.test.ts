import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { condView } from '../src/office/conds.ts'
import { keyOf } from '../src/office/formula.ts'
import { cellFormats, compute, readTable, show, writeTable } from '../src/office/table.ts'
import { useTableFormat } from '../src/office/tabMode.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'
import { LIMITS } from '../src/office/xlsx/notes.ts'
import { openZip } from '../src/office/xlsx/zip.ts'

// Beispieldateien, in deutschem Excel 16 geprüft (fixtures/excel). excel-*: von Excel gespeichert; dmoffice-*: unser Export davon.
// Die .txt halten fest, was Excel in den Zellen anzeigt (Range.Text, Spalten breit genug); #### steht für jede Länge.
cellFormats.on = true; useTableFormat(() => true)
const file = (n: string) => readFileSync(new URL('./fixtures/excel/' + n, import.meta.url))
const open = (n: string) => importSheet(n, file(n), 'de', undefined, true)
const lines = (n: string) => file(n).toString('utf8').split('\n').filter(Boolean).map(l => l.split('\t'))
/** Geschützte Leerzeichen zählen wie einfache; Füllzeichen „*“ hängen an der Spaltenbreite */
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ').replace(/^#+$/, '####')
const fill = (s: string) => norm(s).replace(/ {2,}/g, ' ').replace(/^- /, '-').trim()

describe('Excel: Anzeige wie gemessen', () => {
  it('eigene und einfache Zahlenformate', async () => {
    const { table: t, notes } = await open('dmoffice-formate.xlsx'), off = new Map<string, number>(); let n = 0
    assert.deepEqual(notes.map(x => x.k), ['numberFormat'])
    for (const [sheet, r, c, ...text] of lines('dmoffice-formate.txt')) {
      const x = t.sheets.find(s => s.name === sheet)!.cells[keyOf(Number(r) - 1, Number(c) - 1)], nf = x?.s?.nf, code = nf?.code ?? nf?.k ?? 'Standard', of = code.includes('*') ? fill : norm
      n++
      if (of(text.join('\t')) !== of(show(x?.v, nf, 'de')) && !(code === 'date' && x?.v === 0.99999999)) off.set(code, (off.get(code) ?? 0) + 1)
    }
    assert.equal(n, 3255)
    // Bekannte Grenzen: Standard mit höchstens 11 Zeichen, Monatsnamen anderer Sprachen, negative [ss], Brüche mit riesigen Zahlen; oben das Datum kurz vor Mitternacht (0,99999999)
    assert.deepEqual([...off.keys()].filter(k => !['Standard', 'text', 'General" Stk"', '@', '@" x"', '[$-40C]mmmm', '[ss]', '?/?', '0/0'].includes(k)), [])
    assert.ok([...off.values()].reduce((a, b) => a + b, 0) <= 47, JSON.stringify([...off]))
  })
  it('eingebaute Formatnummern 0 bis 81', async () => {
    const { table: t } = await open('nummern.xlsx'), off: string[] = []
    for (const [id, , ...text] of lines('nummern.txt')) text.forEach((want, c) => {
      const x = t.sheets[0].cells[keyOf(Number(id), c)], got = show(x.v, x.s?.nf, 'de')
      if (fill(want) !== fill(got)) off.push(`${id}: ${want} / ${got}`)
    })
    // Standard (auch dort, wo die Nummer auf Standard zurückfällt) zeigt Excel mit höchstens 11 Zeichen
    assert.deepEqual(off, [0, 23, 24, 25, 26, 49].map(i => `${i}: 46371,60417 / 46371,604166`))
  })
  it('Farbskala über die Werte 1 bis 20', async () => {
    const { table: t } = await open('excel-aussehen.xlsx'), s = t.sheets.find(x => x.name === 'Regeln')!, v = condView(t, compute(t), s)!
    const want = { 2: 'F8766D', 4: 'FA9272', 5: 'FA9F75', 6: 'FBAD78', 7: 'FCBB7A', 8: 'FDC87D', 9: 'FDD680', 10: 'FEE482', 12: 'E7E483', 13: 'D6E082', 14: 'C6DB81', 15: 'B6D680', 17: '95CD7E', 18: '84C87D', 19: '74C37C' }
    assert.deepEqual(Object.fromEntries(Object.keys(want).map(r => [r, v.at(Number(r) - 1, 4)?.s?.bg?.slice(1).toUpperCase()])), want)
  })
})

describe('Excel: gespeicherte Dateien', () => {
  const LOST: Record<string, string[]> = { 'excel-aussehen.xlsx': ['charts'], 'excel-geaendert.xlsx': [], 'excel-formeln.xlsx': ['filterRule', 'protection', 'rich', 'sparklines'], 'dmoffice-aussehen.xlsx': [], 'dmoffice-geaendert.xlsx': [], 'dmoffice-formeln.xlsx': [], 'dmoffice-eigen.xlsx': [] }
  for (const [n, lost] of Object.entries(LOST)) it(`${n}: Hinweise beim Lesen, danach geht nichts mehr verloren`, async () => {
    const x = await open(n); assert.deepEqual(x.notes.map(y => y.k).sort(), lost)
    const t = readTable(writeTable(x.table), 'x'), out = await exportXlsx(t); assert.deepEqual(out.notes, [])
    const y = await importSheet(n, out.data, 'de', undefined, true); assert.deepEqual(y.notes, [])
    y.table.sheets.forEach((s, i) => {
      const a = t.sheets[i]; assert.equal(s.name, a.name)
      assert.deepEqual(s.cells, a.cells, s.name); assert.deepEqual(s.own, a.own, s.name); assert.deepEqual(s.merges, a.merges)
      const rules = (q: typeof s) => Object.values(q.conds ?? {}).sort((c, d) => c.n - d.n).map(({ at, ...z }) => /[A-Z]\$?\d/.test(`${z.a ?? ''}${z.b ?? ''}`) ? { ...z, at } : z)
      assert.deepEqual(rules(s), rules(a), s.name); assert.equal(Object.keys(s.images ?? {}).length, Object.keys(a.images ?? {}).length)
    })
    // Ein Blattname, den ein anderes Blatt benutzt, steht zusätzlich für die ganze Mappe da; danach kommt keiner mehr dazu
    const names = (q: typeof t) => Object.values(q.names ?? {}).map(z => `${z.nm ?? ''} ${z.lo ? 'Blatt' : ''} ${z.f}`).sort(), z = await importSheet(n, (await exportXlsx(readTable(writeTable(y.table), 'y'))).data, 'de', undefined, true)
    for (const [k, v] of Object.entries(t.names ?? {})) assert.ok(Object.values(y.table.names ?? {}).some(q => q.f === v.f && !!q.lo === !!v.lo), k)
    assert.deepEqual(names(z.table), names(y.table))
  })
  it('enthalten keine Verfasser, Pfade und Druckerangaben', async () => {
    for (const n of [...Object.keys(LOST), 'dmoffice-formate.xlsx', 'nummern.xlsx']) {
      const z = openZip(file(n), LIMITS); assert.deepEqual(z.names.filter(p => /printersettings/i.test(p)), [], n)
      for (const p of z.names.filter(q => /\.(xml|rels|vml)$/.test(q))) {
        const x = new TextDecoder().decode((await z.read(p))!)
        assert.doesNotMatch(x, /absPath|[A-Z]:\\|file:\/\/|[\w.]+@[\w-]+\.\w/, n + ' ' + p)
        for (const m of x.matchAll(/<(?:dc:creator|cp:lastModifiedBy|author)>([^<]+)</g)) assert.match(m[1], /^(Beispiel|tc=.*)$/, n + ' ' + p)
      }
    }
  })
})
