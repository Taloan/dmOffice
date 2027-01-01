// [feature:tablesmartart]
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isPic, type Pic } from '../src/office/images.ts'
import { fitSize, isSmartArt, layoutSmart, linesOf, parseOutline, SMART_KINDS, wrap } from '../src/office/smartart.ts'
import { readTable, type Table, writeTable } from '../src/office/table.ts'
import { exportXlsx, importSheet } from '../src/office/xlsx/index.ts'

const pic = (text: string, k: Pic['sa'] extends infer S ? S extends { k: infer K } ? K : never : never = 'process'): Pic => ({ f: '', r: 1, c: 1, x: 4, y: 2, w: 480, h: 270, sa: { k, text } })
const table = (images: Record<string, Pic>): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S', cells: {}, images }] })

describe('SmartArt', () => {
  it('Gliederung: Einrückung macht Unterebenen, leere Zeilen zählen nicht', () => {
    assert.deepEqual(parseOutline('Plan\n  Ziel\n  Budget\n\tDetail\n\nUmsetzung\n  \nTest'), [
      { text: 'Plan', kids: [{ text: 'Ziel', kids: [] }, { text: 'Budget', kids: [{ text: 'Detail', kids: [] }] }] },
      { text: 'Umsetzung', kids: [] }, { text: 'Test', kids: [] }])
    // Weniger eingerückt als die erste Zeile: gleiche Ebene wie das Elternelement
    assert.deepEqual(parseOutline('    A\n  B\nC').map(i => i.text), ['A', 'B', 'C'])
    assert.equal(parseOutline(Array.from({ length: 99 }, (_, i) => `P${i}`).join('\n')).length, 60)
  })
  it('Text umbrechen und Formen in der Fläche', () => {
    assert.deepEqual(wrap('Ein langer Satz mit Worten', 10, 60).length > 1, true)
    for (const k of SMART_KINDS) {
      const shapes = layoutSmart({ k, text: 'Eins\n  a\n  b\nZwei\nDrei\n  c' }, 480, 270)
      assert.ok(shapes.some(s => s.text?.[0] === 'Eins'), k)
      for (const s of shapes) assert.ok(s.x >= -.5 && s.y >= -.5 && s.x + Math.max(0, s.w) <= 480.5 && s.y + Math.max(0, s.h) <= 270.5, `${k} ${JSON.stringify(s)}`)
      // Gleiche Schrift; nur die Spitze der Pyramide darf kleiner sein
      const sizes = shapes.filter(s => s.text && s.k !== 'tri').map(s => s.fs!)
      assert.equal(new Set(sizes).size, 1, `${k}: eine Schriftgröße`)
      for (const s of shapes.filter(s => s.k === 'tri')) assert.ok(s.fs! <= sizes[0], k)
    }
    assert.deepEqual(layoutSmart({ k: 'list', text: '' }, 480, 270), [])
  })
  it('Schrift wird kleiner, bevor ein Wort geteilt wird', () => {
    for (const k of SMART_KINDS) for (const s of layoutSmart({ k, text: 'Planen\nUmsetzen\nPrüfen\nVerbessern' }, 480, 270).filter(s => s.text))
      assert.ok(linesOf(s, Math.max(3, Math.min(s.w, s.h) * .07)).some(l => l.text === s.text![0]), `${k}: ${s.text}`)
    // Ein Wort, das auch klein nicht passt, wird weiter geteilt, und zwar in lesbarer Größe
    assert.ok(fitSize(['Donaudampfschifffahrtsgesellschaft'], 60, 200, 20) > 8)
    assert.equal(fitSize(['Kurz'], 200, 100, 20), 20)
  })
  it('nur gültige SmartArt', () => {
    assert.ok(isPic(pic('A'))); assert.ok(isSmartArt({ k: 'cycle', text: '', tone: 'green' }))
    for (const x of [{ k: 'radial', text: 'A' }, { k: 'list', text: 'A', tone: 'blue' }, { k: 'list', text: 'x'.repeat(4001) }, { k: 'list', text: 'A', neu: 1 }]) assert.ok(!isSmartArt(x), JSON.stringify(x))
    assert.ok(!isPic({ ...pic('A'), f: 'bild' }))
    assert.deepEqual(readTable(writeTable(table({ p001: pic('A\n  B') })), 'x').sheets[0].images, { p001: pic('A\n  B') })
  })
  it('Excel: Formen mit Text, beim Öffnen wieder SmartArt', async () => {
    const pics: Record<string, Pic> = { p001: pic('Plan & Ziel\n  "Budget"\nUmsetzung'), p002: { ...pic('Chef\n  A\n  B', 'hierarchy'), r: 20, sa: { k: 'hierarchy', text: 'Chef\n  A\n  B', tone: 'colorful' } } }
    const { data, notes } = await exportXlsx(table(pics))
    assert.deepEqual(notes, [])
    const back = await importSheet('a.xlsx', data, 'de')
    assert.deepEqual(back.notes, [])
    const got = Object.values(back.table.sheets[0].images ?? {}).sort((a, b) => a.r - b.r)
    assert.deepEqual(got, Object.values(pics))
  })
})
// [/feature:tablesmartart]
