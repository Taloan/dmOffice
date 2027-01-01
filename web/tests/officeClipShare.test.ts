// Kommentare kopierter Zellen zwischen zwei Tabs: zwei getrennte Fassungen des Moduls, verbunden nur über den BroadcastChannel
import assert from 'node:assert/strict'
import test from 'node:test'
import { forgetCopied, forgetLocalData } from '../src/localData.ts'
type Share = typeof import('../src/office/clipShare.ts')
const at = '../src/office/clipShare.ts', a: Share = await import(at + '?a'), b: Share = await import(at + '?b')
const talk = { B2: { id: 'kabcd1', t: 'Bitte prüfen', by: 'Anna', r: { kabcd2: { t: 'Erledigt', by: 'Bernd' } } } }
const soon = () => new Promise(r => setTimeout(r, 60))

test('Der einfügende Tab bekommt die Kommentare zur Kennung, auch derselbe Tab', async () => {
  const id = a.keepComments('7', talk)!
  assert.match(id, /^[0-9a-f]{32}$/); assert.notEqual(a.keepComments('7', talk), id)
  const now = a.keepComments('7', talk)!
  assert.deepEqual(await b.askComments('7', now), talk); assert.deepEqual(await a.askComments('7', now), talk)
  assert.equal(await b.askComments('7', id), null, 'nur das zuletzt Kopierte')
})
test('Ohne Kommentare gibt es keine Kennung, und das Vorige ist vergessen', async () => {
  const id = a.keepComments('7', talk)!
  assert.equal(a.keepComments('7', undefined), undefined); assert.equal(a.keepComments('7', {}), undefined); assert.equal(a.keepComments('', talk), undefined)
  assert.equal(await b.askComments('7', id), null)
})
test('Ein anderes Konto und falsche Kennungen bekommen nichts; das Warten endet', async () => {
  const id = a.keepComments('7', talk)!, t = performance.now()
  assert.equal(await b.askComments('8', id), null); assert.equal(await a.askComments('8', id), null)
  const ms = performance.now() - t; assert.ok(ms > 400 && ms < 5000, String(ms))
  const none = performance.now(); assert.equal(await b.askComments('7', 'x'), null); assert.ok(performance.now() - none < 200)
})
test('Eine Antwort für ein anderes Konto zählt nicht', async () => {
  const id = 'f'.repeat(32), c = new BroadcastChannel('dmoffice-clip')
  c.onmessage = e => { if ((e as MessageEvent).data.t === 'ask') c.postMessage({ t: 'have', id, user: '8', comments: talk }) }
  assert.equal(await b.askComments('7', id), null); c.close()
})
test('Abmelden und Sperren löschen in allen Tabs, danach auch die Frist', async t => {
  for (const forget of [forgetCopied, () => forgetLocalData()]) { const id = a.keepComments('7', talk)!; forget(); await soon(); assert.equal(await a.askComments('7', id), null) }
  const id = a.keepComments('7', talk)!, now = Date.now()
  t.mock.method(Date, 'now', () => now + a.KEEP_MS + 1000)
  assert.equal(await a.askComments('7', id), null); assert.equal(await b.askComments('7', id), null)
})
