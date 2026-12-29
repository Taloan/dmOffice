import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { tightenedKeep, type KeepLimits } from '../src/admin/keepLimits.ts'

const limits = (x: Partial<KeepLimits> = {}): KeepLimits => ({ versionsDays: 90, versionsMb: 1024, trashDays: 30, trashMb: 0, ...x })

describe('Höchstwerte der Aufbewahrung: Rückfrage vor dem Löschen bei allen Benutzern', () => {
  it('kürzere Frist oder kleinere Speichergrenze verlangt die Rückfrage für den betroffenen Bereich', () => {
    assert.deepEqual(tightenedKeep(limits(), limits({ versionsDays: 7 })), ['versions'])
    assert.deepEqual(tightenedKeep(limits(), limits({ versionsMb: 10 })), ['versions'])
    assert.deepEqual(tightenedKeep(limits(), limits({ trashDays: 7 })), ['trash'])
    assert.deepEqual(tightenedKeep(limits(), limits({ versionsDays: 30, trashDays: 14 })), ['versions', 'trash'])
  })
  it('eine erste Vorgabe, wo bisher keine galt, begrenzt ebenfalls', () => {
    assert.deepEqual(tightenedKeep(limits(), limits({ trashMb: 100 })), ['trash'])
    assert.deepEqual(tightenedKeep(limits({ versionsDays: 0 }), limits({ versionsDays: 365 })), ['versions'])
  })
  it('gleich, großzügiger oder ohne Vorgabe braucht keine Rückfrage', () => {
    assert.deepEqual(tightenedKeep(limits(), limits()), [])
    assert.deepEqual(tightenedKeep(limits(), limits({ versionsDays: 365, versionsMb: 0, trashDays: 0 })), [])
  })
})
