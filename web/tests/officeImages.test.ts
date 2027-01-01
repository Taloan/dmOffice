import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readOps, splitOp } from '../src/office/collab.ts'
import { run } from '../src/office/grid.ts'
import { type Pic, picEnd, picHtml, picture, readPicHtml, sameFile, shiftPic, toBytes } from '../src/office/images.ts'
import { insertClipOps } from '../src/office/insertClip.ts'
import { apply, type Op, readTable, type Table, transformAll, writeTable } from '../src/office/table.ts'

const data = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
const pic = (x: Partial<Pic> = {}): Pic => ({ f: 'bild', r: 4, c: 2, x: 7, y: 9, w: 120, h: 80, ...x })
const file = (id = 'bild'): Op => ({ t: 'file', id, name: 'a.png', mime: 'image/png', size: data.length, at: 0, data })
const table = (images: Record<string, Pic> = { p001: pic() }): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'S', cells: { A1: { v: 1 } }, ...(Object.keys(images).length ? { images } : {}) }, { id: 'z', name: 'Z', cells: {} }], ...(Object.keys(images).length ? { files: { bild: { name: 'a.png', mime: 'image/png', data } } } : {}) })
const there = (t: Table, n = 0) => t.sheets[n].images?.p001
/** Schritte ausführen und zurücknehmen: danach wie vorher */
const both = (t: Table, ops: Op[]) => { const r = run(t, ops), back = run(r.table, r.step.back); assert.deepEqual(back.table, t); assert.deepEqual(run(back.table, back.step.back).table, r.table); return r.table }

describe('Bilder in der Tabelle', () => {
  it('einfügen, verschieben, vergrößern, löschen und zurück', () => {
    const t = both(table({}), [{ t: 'image', s: 's', c: { p001: pic({ alt: 'Haus' }) } }, file()])
    assert.equal(t.files!.bild.data, data)
    assert.deepEqual(there(both(t, [{ t: 'image', s: 's', c: { p001: { r: 0, c: 0, x: 1, y: 2 } } }])), pic({ r: 0, c: 0, x: 1, y: 2, alt: 'Haus' }))
    assert.equal(there(both(t, [{ t: 'image', s: 's', c: { p001: { w: 60, h: 40 } } }]))!.w, 60)
    assert.equal(there(both(t, [{ t: 'image', s: 's', c: { p001: { alt: null } } }]))!.alt, undefined)
    const off = both(t, [{ t: 'image', s: 's', c: { p001: null } }])
    assert.equal(off.files, undefined); assert.equal(off.sheets[0].images, undefined)
  })
  it('Daten stehen einmal in der Datei und bleiben, solange ein Bild sie zeigt', () => {
    let t = apply(table(), { t: 'image', s: 'z', c: { p001: pic() } })
    assert.equal(writeTable(t).split(data).length, 2)
    t = apply(t, { t: 'image', s: 's', c: { p001: null } }); assert.ok(t.files!.bild)
    t = both(t, [{ t: 'delSheet', s: 'z' }]); assert.equal(t.files, undefined)
    assert.equal(sameFile(table().files, { name: 'b.png', mime: 'image/png', data }), 'bild')
  })
  it('auf ein anderes Blatt umziehen', () => {
    const t = both(table(), [{ t: 'image', s: 'z', c: { p002: pic() } }, { t: 'image', s: 's', c: { p001: null } }])
    assert.ok(t.files!.bild && t.sheets[1].images!.p002 && !t.sheets[0].images)
  })
  it('der Anker wandert mit Zeilen und Spalten; ist seine Zelle gelöscht, bleibt das Bild an der Stelle', () => {
    const at = (op: Op) => { const p = there(both(table(), [op]))!; return [p.r, p.c, p.x, p.y] }
    assert.deepEqual(at({ t: 'ins', s: 's', axis: 'row', at: 4, n: 3 }), [7, 2, 7, 9])
    assert.deepEqual(at({ t: 'ins', s: 's', axis: 'row', at: 5, n: 3 }), [4, 2, 7, 9])
    assert.deepEqual(at({ t: 'del', s: 's', axis: 'row', at: 0, n: 2 }), [2, 2, 7, 9])
    assert.deepEqual(at({ t: 'del', s: 's', axis: 'row', at: 3, n: 5 }), [3, 2, 7, 0])
    assert.deepEqual(at({ t: 'del', s: 's', axis: 'col', at: 2, n: 1 }), [4, 2, 0, 9])
    assert.deepEqual(at({ t: 'ins', s: 'z', axis: 'col', at: 0, n: 1 }), [4, 2, 7, 9])
    assert.deepEqual(at({ t: 'sort', s: 's', r: 0, c1: 0, c2: 3, from: [4, 3, 2, 1, 0] }), [4, 2, 7, 9])
    assert.deepEqual(shiftPic({ w: 5, h: 5 }, 'row', 0, 1), { w: 5, h: 5 })
  })
  it('gleichzeitig: in beiden Reihenfolgen derselbe Stand', () => {
    const mine: Op[] = [{ t: 'image', s: 's', c: { p001: { r: 6, c: 3, x: 1, y: 1 } } }, { t: 'image', s: 's', c: { p001: null } }, { t: 'image', s: 's', c: { p009: pic({ r: 8 }) } }, { t: 'image', s: 's', c: { p001: { w: 9, h: 9 } } }]
    const theirs: Op[] = [{ t: 'ins', s: 's', axis: 'row', at: 2, n: 2 }, { t: 'del', s: 's', axis: 'row', at: 3, n: 5 }, { t: 'del', s: 's', axis: 'col', at: 1, n: 2 }, { t: 'renSheet', s: 's', name: 'Neu' }, { t: 'delSheet', s: 's' }]
    for (const a of mine) for (const b of theirs) assert.deepEqual(transformAll(a, b, 'S').reduce(apply, apply(table(), b)), transformAll(b, a, 'S', true).reduce(apply, apply(table(), a)))
  })
  it('ausgeschnittene Zeilen nehmen ihre Bilder mit, auch auf ein anderes Blatt', () => {
    const t = table({ p001: pic(), p002: pic({ r: 1 }) }), clip = { text: '', sheet: 's', box: { r1: 4, r2: 5, c1: 0, c2: 0 }, cells: [[null], [null]], cut: true, whole: 'row' as const }
    const up = insertClipOps(t, 's', 'row', 1, clip)!, x = both(t, up.ops).sheets[0].images!
    assert.deepEqual([x.p001.r, x.p002.r], [1, 3])
    const over = both(t, insertClipOps(t, 'z', 'row', 0, clip)!.ops)
    assert.equal(over.sheets[1].images!.p001.r, 0); assert.deepEqual(Object.keys(over.sheets[0].images!), ['p002']); assert.ok(over.files!.bild)
  })
  it('große Bilddaten gehen in Teilen, zusammen ergeben sie dasselbe', () => {
    const big: Op = { ...file() as Extract<Op, { t: 'file' }>, data: 'ABCD'.repeat(5000), size: 20000 }, parts = splitOp(big, 3000)
    assert.ok(parts.length > 6 && parts.every(p => JSON.stringify(p).length <= 3000)); assert.deepEqual(readOps(JSON.parse(JSON.stringify(parts))), parts)
    const none = apply(table({}), { t: 'image', s: 's', c: { p001: pic() } }), half = parts.slice(0, 3).reduce(apply, none), full = parts.reduce(apply, none)
    assert.equal(half.files!.bild.size, 20000); assert.equal(readTable(writeTable(half), 'x').files!.bild.size, 20000)
    assert.deepEqual(full.files!.bild, { name: 'a.png', mime: 'image/png', data: 'ABCD'.repeat(5000) })
    assert.deepEqual(parts.slice(3).reduce(apply, half), full)
    // Teile in falscher Folge oder ohne Bild dazu bewirken nichts
    assert.equal(apply(none, parts[2]), none); assert.equal(apply(table({}), file('anders')).files, undefined)
  })
  it('nur Rasterformate, keine Adressen: in der Datei und in jeder Sendung', () => {
    const bad = (x: object, f: object = {}) => writeTable({ ...table(), sheets: [{ ...table().sheets[0], images: { p001: { ...pic(), ...x } } }], files: { bild: { name: 'a', mime: 'image/png', data, ...f } } } as Table)
    for (const t of [bad({ w: 0 }), bad({ f: '../x' }), bad({ crop: [0.6, 0, 0.6, 0] }), bad({}, { mime: 'image/svg+xml' }), bad({}, { data: 'https://x.de/a.png' }), bad({}, { data: undefined })]) assert.throws(() => readTable(t, 'x'), /format/)
    assert.ok(readTable(bad({ neu: 1 }), 'x').sheets[0].images!.p001)
    assert.deepEqual(readOps([{ ...file(), mime: 'image/svg+xml' }, { ...file(), data: 'http://x' }, { ...file(), at: 2 }, { ...file(), size: 8 }, { t: 'image', s: 's', c: { p001: { f: 'http://x' }, '<b>': pic() } }]), [])
    assert.deepEqual(readOps([{ t: 'image', s: 's', c: { p001: { r: 1, w: -3, src: 'http://x' } } }]), [{ t: 'image', s: 's', c: { p001: { r: 1 } } }])
    const sheet = { id: 'n', name: 'N', cells: {}, images: { p001: pic(), p002: { f: 'x' } } }
    assert.deepEqual((readOps([{ t: 'addSheet', at: 0, sheet }])[0] as Extract<Op, { t: 'addSheet' }>).sheet.images, { p001: pic() })
  })
  it('Daten ohne Bild entfallen beim Lesen', () => assert.equal(readTable(writeTable({ ...table({}), files: table().files }), 'x').files, undefined))
  it('Reichweite, Zwischenablage, Bildgröße', () => {
    assert.deepEqual(picEnd({ id: 's', name: 'S', cells: {}, rows: { 5: 100 } }, pic(), 24, 96), { row: 5, col: 3 })
    const f = table().files!.bild, x = readPicHtml('<meta charset=utf-8>' + picHtml('abc123', f, pic()))!
    assert.deepEqual([x.token, x.file!.data, x.w, x.h], ['abc123', data, 120, 80])
    assert.equal(readPicHtml('<img src="https://x.de/a.png">')!.file, null); assert.equal(readPicHtml('<img src="data:image/svg+xml;base64,AAAA">')!.file, null)
    assert.equal(readPicHtml('<table><tr><td><img src="x"></table>'), null); assert.equal(readPicHtml('Text'), null)
    assert.deepEqual(picture(toBytes(f)), { mime: 'image/png', w: 2, h: 1, turned: false })
  })
})
