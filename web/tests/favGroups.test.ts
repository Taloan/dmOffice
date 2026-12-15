import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { favAccountCount, favoriteGroups, moveGroup, neighborInGroup } from '../src/mail/favGroups.ts'

const favs = ['b|INBOX', '*|__unified', 'a|INBOX', 'b|Rechnungen', 'a|Sent', 'c|INBOX']

describe('favGroups', () => {
  it('Gruppen an der Stelle des ersten Favoriten, Sammel-Favoriten oben', () => {
    assert.deepEqual(favoriteGroups(favs), [
      { account: '*', keys: ['*|__unified'] },
      { account: 'b', keys: ['b|INBOX', 'b|Rechnungen'] },
      { account: 'a', keys: ['a|INBOX', 'a|Sent'] },
      { account: 'c', keys: ['c|INBOX'] },
    ])
  })
  it('gespeicherte Reihenfolge zuerst, Rest nach erstem Favoriten', () => {
    assert.deepEqual(favoriteGroups(favs, ['a', 'x']).map(g => g.account), ['*', 'a', 'b', 'c'])
    assert.deepEqual(favoriteGroups(favs, ['c', 'a', 'b']).map(g => g.account), ['*', 'c', 'a', 'b'])
  })
  it('Ordnerpfad mit senkrechtem Strich', () => {
    assert.deepEqual(favoriteGroups(['a|x|y']), [{ account: 'a', keys: ['a|x|y'] }])
  })
  it('Postfächer zählen ohne Sammel-Favoriten', () => {
    assert.equal(favAccountCount(['*|__unified', 'a|INBOX', 'a|Sent']), 1)
    assert.equal(favAccountCount(favs), 3)
  })
  it('Kopf ziehen', () => {
    assert.deepEqual(moveGroup(['b', 'a', 'c'], 'c', 'b', false), ['c', 'b', 'a'])
    assert.deepEqual(moveGroup(['b', 'a', 'c'], 'b', 'c', true), ['a', 'c', 'b'])
    assert.deepEqual(moveGroup(['b', 'a'], 'b', 'b', true), ['b', 'a'])
  })
  it('Nachbar in derselben Gruppe', () => {
    assert.equal(neighborInGroup(favs, 'b|Rechnungen', -1), 'b|INBOX')
    assert.equal(neighborInGroup(favs, 'b|INBOX', -1), null)
    assert.equal(neighborInGroup(favs, 'a|INBOX', 1), 'a|Sent')
    assert.equal(neighborInGroup(favs, 'a|Sent', 1), null)
  })
})
