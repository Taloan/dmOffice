import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fromExcel, isTurn, placeTurned, STACKED, stackedColumns, toExcel, turnedAlign, turnedRoom, turnedSize } from '../src/office/turn.ts'

describe('Textdrehung', () => {
  it('Schreibweise von Excel hin und zurück', () => {
    for (const [x, rot] of [[45, 45], [90, 90], [91, -1], [135, -45], [180, -90], [255, STACKED]]) { assert.equal(fromExcel(x), rot); assert.equal(toExcel(rot), x) }
    assert.equal(fromExcel(0), undefined); assert.equal(fromExcel(200), undefined); assert.equal(fromExcel(NaN), undefined)
    assert.ok(!isTurn(91) && !isTurn(0) && !isTurn('45') && !isTurn(1.5))
  })
  it('Platzbedarf', () => {
    const r = turnedSize(100, 20, 90); assert.ok(Math.abs(r.w - 20) < 1e-9 && Math.abs(r.h - 100) < 1e-9)
    assert.ok(Math.abs(turnedSize(100, 20, -45).w - 120 / Math.SQRT2) < 1e-9); assert.deepEqual(turnedSize(12, 80, STACKED), { w: 12, h: 80 })
    assert.ok(Math.abs(turnedRoom(100, 20, 90) - 100) < 1e-9)
  })
  it('Lage in der Zelle', () => {
    // 90 Grad, zentriert: Der Block 60 × 20 liegt mit seiner Mitte in der Mitte der Zelle
    const p = placeTurned({ w: 40, h: 100 }, 60, 20, 90, 'center', 'middle'); assert.ok(Math.abs(p.left + 30 - 20) < 1e-9 && Math.abs(p.top + 10 - 50) < 1e-9)
    // Zu lang: nach oben laufender Text beginnt unten, nach unten laufender oben
    const up = placeTurned({ w: 40, h: 50 }, 80, 20, 90, 'center', 'top'), down = placeTurned({ w: 40, h: 50 }, 80, 20, -90, 'center', 'bottom')
    assert.ok(Math.abs(up.top + 10 + 40 - 48) < 1e-9); assert.ok(Math.abs(down.top + 10 - 40 - 2) < 1e-9)
    assert.equal(turnedAlign(90, 'center', 'bottom'), 'left'); assert.equal(turnedAlign(-90, 'center', 'bottom'), 'right'); assert.equal(turnedAlign(45, 'right', 'top'), 'right')
    assert.deepEqual(stackedColumns('Ja\nNö'), ['J\na', 'N\nö'])
  })
})
