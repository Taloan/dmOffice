// Passwortgeschützte OpenDocument-Dateien (.odt, .ods); gehört zu den Schaltern officepw und odf
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { importDocx } from '../src/office/docx/index.ts'
import { importSheet } from '../src/office/xlsx/index.ts'
import { decryptOoxml } from '../src/office/pw/ooxml.ts'
import { decryptOdf, odfEncrypted } from '../src/office/pw/odfCrypt.ts'
import { PwError } from '../src/office/pw/errors.ts'
import { protect, protection, unprotect } from '../src/office/pw/index.ts'

// Die Dateien unter tests/fixtures/officepw sind mit LibreOffice erzeugt (Passwort abc123), der Inhalt ist erfunden.
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/officepw/${n}`, import.meta.url)))
const PW = 'abc123'
const text = async (zip: Uint8Array) => (await importDocx(zip)).text
const cells = async (zip: Uint8Array, name: string) => JSON.stringify((await importSheet(name, zip, 'de')).table).replace(/"id":"[a-z0-9]+"/g, '"id":"-"')
const code = async (f: () => Promise<unknown>) => { try { await f() } catch (e) { return e instanceof PwError ? e.code : 'other:' + e } return 'ok' }

for (const [n, kind] of [['gcm.odt', 'doc'], ['gcm.ods', 'sheet'], ['cbc.odt', 'doc'], ['blowfish.odt', 'doc'], ['blowfish.ods', 'sheet']] as const) {
  test(`LibreOffice-Datei öffnen: ${n}`, async () => {
    assert.equal(await protection(fx(n)), 'odf')
    const z = await unprotect(fx(n), 'odf', PW)
    assert.equal(await protection(z), null)
    if (kind === 'doc') assert.match(await text(z), /Geheimer Text/); else assert.match(await cells(z, n), /Äpfel/)
  })
}

test('falsches Passwort wird erkannt (odt)', async () => {
  for (const n of ['gcm.odt', 'cbc.odt', 'blowfish.odt']) assert.equal(await code(() => decryptOdf(fx(n), 'falsch')), 'wrong', n)
})

test('Unverschlüsselte Dateien gelten als ungeschützt (odf)', async () => {
  assert.equal(await odfEncrypted(await decryptOoxml(fx('agile.docx'), PW)), false)
})

test('Rundlauf: odt und ods verschlüsseln und wieder lesen', async () => {
  for (const n of ['gcm.odt', 'gcm.ods']) {
    const zip = await decryptOdf(fx(n), PW), enc = await protect(n, zip, 'Pässwörd 1')
    assert.ok(await odfEncrypted(enc))
    const back = await decryptOdf(enc, 'Pässwörd 1')
    if (n.endsWith('odt')) assert.equal(await text(back), await text(zip)); else assert.equal(await cells(back, n), await cells(zip, n))
    assert.equal(await code(() => decryptOdf(enc, 'anders')), 'wrong')
  }
})

test('Zip mit verändertem Manifest und kaputte Daten werfen nur PwError', async () => {
  const enc = fx('cbc.odt')
  for (const n of [10, 100, enc.length - 10]) assert.ok(['broken', 'tooBig', 'unsupported'].includes(await code(() => decryptOdf(enc.subarray(0, n), PW))))
  const bad = enc.slice(); for (let i = 1500; i < 1560; i++) bad[i] ^= 0x55
  assert.ok(['wrong', 'broken'].includes(await code(() => decryptOdf(bad, PW))))
})
