import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { audienceMissing, isRestricted, setEveryone, setPerson } from '../src/admin/mountAudience.ts'

describe('Server-Mount: wer ihn sieht', () => {
  it('die letzte Person abwählen macht den Mount nicht für alle sichtbar', () => {
    const none = setPerson({ users: ['anna'] }, 'anna', false)
    assert.deepEqual(none.users, [])
    assert.equal(isRestricted(none), true)
    assert.equal(audienceMissing(none), true)
  })
  it('„alle“ gilt nur nach ausdrücklicher Wahl oder im gespeicherten Stand ohne Personen', () => {
    assert.equal(isRestricted({ users: [] }), false)
    assert.equal(audienceMissing({ users: [] }), false)
    const all = setEveryone(true, ['anna', 'ben'])
    assert.deepEqual(all, { users: [], restricted: false })
    assert.equal(audienceMissing(all), false)
  })
  it('„alle“ aus beginnt mit allen Benutzern; ohne bekannte Benutzer fehlt die Auswahl', () => {
    assert.deepEqual(setEveryone(false, ['anna', 'ben']), { users: ['anna', 'ben'], restricted: true })
    assert.equal(audienceMissing(setEveryone(false, [])), true)
  })
  it('Personen an- und abwählen, ohne Doppelte', () => {
    const one = setPerson({ users: ['anna'] }, 'ben', true)
    assert.deepEqual(setPerson(one, 'ben', true).users, ['anna', 'ben'])
    assert.deepEqual(setPerson(one, 'anna', false).users, ['ben'])
    assert.equal(audienceMissing(one), false)
  })
})
