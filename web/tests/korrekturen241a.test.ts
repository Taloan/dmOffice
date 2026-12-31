// Kleine Korrekturen aus 2.4.1: Empfänger ohne vollständige Adresse, Fälligkeit mit Uhrzeit, Kalendertag des Geräts
process.env.TZ = 'Europe/Berlin'
import assert from 'node:assert/strict'
import test from 'node:test'
import { badAddress } from '../src/mail/badAddress.ts'
import { localDay } from '../src/shell/localDay.ts'
import { dueClock, dueDay, makeDue } from '../src/tasks/due.ts'

test('Nur vollständige Mailadressen gelten als Empfänger', () => {
  for (const good of ['anna@beispiel.de', 'ben@localhost', '"Größe, Anna" <anna@beispiel.de>', 'Anna <anna@beispiel.de>', '"a b"@beispiel.de']) assert.equal(badAddress(good), false, good)
  for (const bad of ['anna', 'anna@', '@beispiel.de', '"Anna" <anna>', 'Anna <>', 'anna @beispiel.de x']) assert.equal(badAddress(bad), true, bad)
})

test('Tag des Geräts kurz nach Mitternacht', () => {
  assert.equal(localDay(new Date('2026-12-29T23:30:00Z')), '2026-12-30')
})

test('Uhrzeit einer Aufgabe bleibt beim Ändern des Tages stehen', () => {
  const task = { due: '2026-12-31T08:00:00Z', dueAllDay: false }
  assert.equal(dueClock(task), '09:00')
  assert.equal(dueDay(task.due), '2026-12-31')
  // Im Juli gilt Sommerzeit: 9 Uhr bleibt 9 Uhr
  assert.deepEqual(makeDue('2027-07-01', dueClock(task)), { due: '2027-07-01T07:00:00.000Z', dueAllDay: false })
  assert.deepEqual(makeDue('2027-07-01', ''), { due: '2027-07-01', dueAllDay: true })
  assert.deepEqual(makeDue('', '09:00'), { due: null, dueAllDay: true })
  assert.equal(dueClock({ due: '2026-12-31', dueAllDay: true }), '')
})
