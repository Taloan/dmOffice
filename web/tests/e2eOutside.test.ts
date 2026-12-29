// Wege, die ein Cookie setzen, dürfen nicht durch den Umschlag laufen (er lässt Set-Cookie weg); das Passwort eines
// Cryptomator-Tresors dagegen nie am Umschlag vorbei.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { e2eFetch } from '../src/e2e.ts'

test('Kennung des Browsers geht am Umschlag vorbei', async () => {
  const calls: string[] = []
  const before = globalThis.fetch
  globalThis.fetch = (async (url: string) => { calls.push(String(url)); return new Response('{}', { status: 200 }) }) as typeof fetch
  try {
    for (const url of ['/api/tresor/open', '/api/files/vault/device']) {
      calls.length = 0
      await e2eFetch(url, { method: 'POST', body: '{}' })
      assert.deepEqual(calls, [url])
    }
  } finally { globalThis.fetch = before }
})

test('Das Passwort des Cryptomator-Tresors bleibt im Umschlag', () => {
  const e2e = readFileSync(new URL('../src/e2e.ts', import.meta.url), 'utf8')
  assert.ok(!e2e.includes("'/api/files/vault/unlock'"))
  const view = readFileSync(new URL('../src/files/FilesView.tsx', import.meta.url), 'utf8')
  assert.ok(view.indexOf("'/api/files/vault/device'") > 0 && view.indexOf("'/api/files/vault/device'") < view.indexOf("'/api/files/vault/unlock'"))
})
