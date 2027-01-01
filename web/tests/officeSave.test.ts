import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { SAVE_AFTER, SAVE_LATEST, saveDelay } from '../src/office/saveTimer.ts'

describe('Tabelle: automatisch speichern', () => {
  it('einzelne Änderung: kurz danach', () => assert.equal(saveDelay(1000, 1000), SAVE_AFTER))
  it('ununterbrochene Arbeit: jede Änderung stellt die Uhr neu, gespeichert wird trotzdem spätestens zur Obergrenze', () => {
    let due = 0, now = 0
    for (; now < 60000; now += 500) { if (due && now >= due) break; due = now + saveDelay(0, now) }
    assert.equal(now, SAVE_LATEST)
  })
  it('überfällig: sofort', () => assert.equal(saveDelay(1, 99999), 0))
})
