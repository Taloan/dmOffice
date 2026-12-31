// Office verlassen: erst, wenn die letzten Eingaben beim Office-Server sind (src/files/officeLeave.ts)
import assert from 'node:assert/strict'
import test from 'node:test'
import { leaveState, onEditorMessage, settled } from '../src/files/officeLeave.ts'

/** Uhr ohne Warten; at: was zu welchem Zeitpunkt geschieht */
const run = (s = leaveState(), at: Record<number, () => void> = {}) => {
  let t = 0
  return { done: settled(s, 600, 8000, 50, () => t, async ms => { t += ms; at[t]?.() }), time: () => t }
}

test('Ohne offene Änderung genügt die kurze Ruhezeit', async () => {
  const r = run()
  assert.equal(await r.done, true)
  assert.equal(r.time(), 600)
})

test('Meldung über die letzte Eingabe kommt erst während des Wartens', async () => {
  const s = leaveState()
  const r = run(s, { 300: () => { s.unsent = true }, 2000: () => { s.unsent = false } })
  assert.equal(await r.done, true)
  assert.ok(r.time() >= 2500)
})

test('Office-Server nimmt nichts an: nach der Grenze entscheidet der Benutzer', async () => {
  const s = leaveState(); s.unsent = true
  const r = run(s)
  assert.equal(await r.done, false)
  assert.equal(r.time(), 8000)
})

test('Collabora: Antwort auf Speichern', async () => {
  const s = leaveState()
  onEditorMessage(s, 'Doc_ModifiedStatus', { Modified: true })
  assert.equal(s.unsent, true)
  s.asked = true
  const r = run(s, { 400: () => onEditorMessage(s, 'Action_Save_Resp', { success: true }) })
  assert.equal(await r.done, true)

  const u = leaveState(); u.asked = true
  onEditorMessage(u, 'Action_Save_Resp', { success: false, result: 'unmodified' })
  assert.deepEqual(u, leaveState())

  const f = leaveState(); f.asked = true
  onEditorMessage(f, 'Action_Save_Resp', { success: false, result: 'error' })
  assert.equal(await run(f).done, false)
})
