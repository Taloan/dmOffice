// Daten im Browser gehören dem Benutzer, der zuletzt angemeldet war
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rememberUser } from '../src/localData.ts'

function browser(local: Record<string, string>, session: Record<string, string>) {
  const make = (init: Record<string, string>) => {
    const s = Object.assign(Object.create({
      getItem(k: string) { return Object.hasOwn(this, k) ? this[k] : null }, setItem(k: string, v: string) { this[k] = v }, removeItem(k: string) { delete this[k] },
    }), init)
    return s as Record<string, string>
  }
  const w = { localStorage: make(local), sessionStorage: make(session) }
  ;(globalThis as Record<string, unknown>).window = w
  return w
}

test('Derselbe Benutzer behält alles, auch beim ersten Mal', () => {
  const w = browser({ 'dmoffice.chat.outbox': '[1]' }, { x: '1' })
  assert.equal(rememberUser('a'), false)
  assert.equal(rememberUser('a'), false)
  assert.equal(w.localStorage['dmoffice.chat.outbox'], '[1]')
  assert.equal(w.sessionStorage.x, '1')
})

test('Bei einem anderen Benutzer bleiben nur Sprache, Hell/Dunkel und der Tresor des Geräts', () => {
  const w = browser({ 'dmoffice.user': 'a', 'dmoffice.chat.outbox': '[1]', 'dmoffice.lang': 'en', 'dmoffice.theme': 'dark', 'dm.tresor.device.a': 'k' }, { 'dmoffice.user': 'a', x: '1' })
  assert.equal(rememberUser('b'), 'browser')
  assert.deepEqual({ ...w.localStorage }, { 'dmoffice.user': 'b', 'dmoffice.lang': 'en', 'dmoffice.theme': 'dark', 'dm.tresor.device.a': 'k' })
  assert.deepEqual({ ...w.sessionStorage }, { 'dmoffice.user': 'b' })
  assert.equal(rememberUser('b'), false) // nach dem Neuladen geht es normal weiter
})

test('Ein zweiter Tab des vorigen Benutzers räumt nur seinen eigenen Speicher auf', () => {
  const w = browser({ 'dmoffice.user': 'b', 'dmoffice.basket': '[2]' }, { 'dmoffice.user': 'a', x: '1' })
  assert.equal(rememberUser('b'), 'tab') // das Abo für Benachrichtigungen gehört schon dem neuen Benutzer
  assert.equal(w.localStorage['dmoffice.basket'], '[2]')
  assert.equal(w.sessionStorage.x, undefined)
})

test('Ein neuer Tab erkennt den Wechsel des Benutzers im Browser', () => {
  browser({ 'dmoffice.user': 'a' }, {})
  assert.equal(rememberUser('b'), 'browser')
})

test('Die Oberfläche prüft den Benutzer, bevor sie lädt', () => {
  const load = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8').match(/const load = useCallback[\s\S]*?setState\(s\)/)![0]
  assert.match(load, /const other = s\.loggedIn && s\.user && rememberUser\(s\.user\.id\)\n\s*if \(other === 'browser'\) await dropWebPush\(\)[^\n]*\n\s*if \(other\) \{ location\.reload\(\); return \}/)
})
