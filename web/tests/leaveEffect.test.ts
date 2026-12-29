import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { leaveEffect } from '../src/chat/leaveEffect.ts'

const members = [{ id: 'anna' }, { id: 'ben' }, { id: 'cem' }]
const spaces = [
  { kind: 'calendar', owner: 'anna', mine: true },
  { kind: 'folder', owner: 'anna', mine: true },
  { kind: 'notes', owner: 'ben', mine: false },
]

describe('Gruppe verlassen: Rückfrage nennt die Folgen für die anderen', () => {
  it('wer geht, erfährt, welche Gruppenräume bei ihm liegen und für die anderen enden', () => {
    assert.deepEqual(leaveEffect(members, spaces, null, 'anna'), { kinds: ['calendar', 'folder'], last: false, unknown: false })
  })
  it('ohne eigene Räume bleibt die Rückfrage ohne Zusatz', () => {
    assert.deepEqual(leaveEffect(members, spaces.map(x => ({ ...x, mine: x.owner === 'cem' })), null, 'cem'), { kinds: [], last: false, unknown: false })
    assert.deepEqual(leaveEffect(members, [], null, 'anna'), { kinds: [], last: false, unknown: false })
  })
  it('beim Entfernen zählen die Räume des Entfernten, nicht die eigenen', () => {
    assert.deepEqual(leaveEffect(members, spaces, 'ben', 'anna'), { kinds: ['notes'], last: false, unknown: false })
    assert.deepEqual(leaveEffect(members, spaces, 'cem', 'anna'), { kinds: [], last: false, unknown: false })
  })
  it('das letzte Mitglied erfährt, dass der Verlauf endgültig gelöscht wird', () => {
    assert.deepEqual(leaveEffect([{ id: 'anna' }], spaces, null, 'anna'), { kinds: [], last: true, unknown: false })
    assert.deepEqual(leaveEffect([], null, null, 'anna'), { kinds: [], last: true, unknown: false })
  })
  it('lassen sich die Räume nicht laden, nennt die Rückfrage die Folge allgemein statt gar nicht', () => {
    assert.deepEqual(leaveEffect(members, null, null, 'anna'), { kinds: [], last: false, unknown: true })
    assert.deepEqual(leaveEffect(members, null, 'ben', 'anna'), { kinds: [], last: false, unknown: true })
  })
})
