// [feature:pdfedit]
// PDF-Editor: Seitenliste, Seitenbereiche, Zeilenrechtecke und Textsuche
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { appendPages, findInItems, initialPages, isUntouched, mergeRects, movePages, parseRange, removePages, rotatePages, type TextItem } from '../src/pdf/model.ts'

const ids = (l: { page: number; doc: number }[]) => l.map(p => `${p.doc}:${p.page}`).join(' ')

describe('PDF-Editor: Seitenliste', () => {
  it('drehen, löschen, verschieben', () => {
    let l = initialPages(4)
    assert.ok(isUntouched(l, 4))
    l = rotatePages(l, new Set([l[1].id]), 90)
    assert.deepEqual(l.map(p => p.rot), [0, 90, 0, 0])
    l = rotatePages(l, new Set([l[1].id]), -180)
    assert.equal(l[1].rot, 270)
    assert.ok(!isUntouched(l, 4))
    l = movePages(l, new Set([l[0].id]), 3)
    assert.equal(ids(l), '0:1 0:2 0:3 0:0')
    l = movePages(l, new Set([l[3].id, l[2].id]), 0)
    const r = removePages(l, new Set([l[0].id]))
    assert.equal(r.length, 3)
    assert.equal(removePages(r, new Set(r.map(p => p.id))).length, 3, 'letzte Seiten bleiben')
  })
  it('Mehrfachauswahl behält die bisherige Reihenfolge', () => {
    const l = initialPages(5)
    const m = movePages(l, new Set([l[3].id, l[1].id]), 0)
    assert.equal(ids(m), '0:1 0:3 0:0 0:2 0:4')
    const e = movePages(l, new Set([l[0].id]), 99)
    assert.equal(ids(e), '0:1 0:2 0:3 0:4 0:0')
  })
  it('Anhängen und Einfügen', () => {
    const l = appendPages(initialPages(2), 1, 3)
    assert.equal(ids(l), '0:0 0:1 1:0 1:1 1:2')
    assert.equal(ids(appendPages(initialPages(2), 1, 1, 1)), '0:0 1:0 0:1')
  })
})

describe('PDF-Editor: Seitenbereich', () => {
  it('Eingaben', () => {
    assert.deepEqual(parseRange('', 4), [0, 1, 2, 3])
    assert.deepEqual(parseRange('1-3,5', 6), [0, 1, 2, 4])
    assert.deepEqual(parseRange(' 2 ; 1 ', 3), [0, 1])
    assert.deepEqual(parseRange('3-', 5), [2, 3, 4])
    assert.deepEqual(parseRange('-2', 5), [0, 1])
    assert.deepEqual(parseRange('4-2', 5), [1, 2, 3])
    assert.deepEqual(parseRange('2,2,1-2', 3), [0, 1])
    assert.equal(parseRange('0', 3), null)
    assert.equal(parseRange('4', 3), null)
    assert.equal(parseRange('a', 3), null)
    assert.equal(parseRange('1-,', 3), null)
  })
})

describe('PDF-Editor: Markierung und Suche', () => {
  it('Rechtecke einer Zeile werden eins, Zeilen bleiben getrennt', () => {
    const m = mergeRects([{ x: 10, y: 100, w: 20, h: 10 }, { x: 31, y: 100.5, w: 20, h: 10 }, { x: 10, y: 80, w: 30, h: 10 }, { x: 5, y: 5, w: 0.1, h: 10 }])
    assert.equal(m.length, 2)
    assert.deepEqual([m[0].x, m[0].w], [10, 41])
    assert.equal(m[1].y, 80)
  })
  const items: TextItem[] = [
    { str: 'Hallo Welt', x: 50, y: 700, w: 100, h: 10 },
    { str: 'zweite Zeile', x: 50, y: 680, w: 120, h: 10 },
    { str: 'Wel', x: 50, y: 660, w: 30, h: 10 }, { str: 't Ende', x: 80, y: 660, w: 60, h: 10 },
  ]
  it('findet unabhängig von Groß- und Kleinschreibung, mit Rechteck anteilig', () => {
    const h = findInItems(items, 'WELT', 2)
    assert.equal(h.length, 2)
    assert.equal(h[0].page, 2)
    assert.equal(h[0].rects.length, 1)
    assert.equal(h[0].rects[0].x, 50 + 100 * 6 / 10)
    assert.equal(h[0].rects[0].w, 100 * 4 / 10)
    assert.equal(h[0].before.endsWith('Hallo '), true)
  })
  it('Treffer über zwei Textstücke ergibt zwei Rechtecke; Zeilenwechsel zählt als Leerzeichen', () => {
    const h = findInItems(items, 'welt ende')
    assert.equal(h.length, 1)
    assert.equal(h[0].rects.length, 2)
    assert.equal(findInItems(items, 'welt zweite').length, 1)
    assert.equal(findInItems(items, '').length, 0)
    assert.equal(findInItems(items, 'gibtesnicht').length, 0)
  })
})
// [/feature:pdfedit]
