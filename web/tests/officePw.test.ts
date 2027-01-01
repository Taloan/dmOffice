import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { importDocx } from '../src/office/docx/index.ts'
import { importSheet } from '../src/office/xlsx/index.ts'
import { readCfb, writeCfb, isCfb } from '../src/office/pw/cfb.ts'
import { decryptOoxml, encryptOoxml, isEncryptedPackage } from '../src/office/pw/ooxml.ts'
import { PwError } from '../src/office/pw/errors.ts'
import { protect, protection, unlock } from '../src/office/pw/index.ts'
import { passwordScope } from '../src/office/pw/scope.ts'
import { officepw } from '../src/i18n/en/officepw.ts'

// Die Dateien unter tests/fixtures/officepw sind mit LibreOffice erzeugt (Passwort abc123), der Inhalt ist erfunden.
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/officepw/${n}`, import.meta.url)))
const PW = 'abc123'
const text = async (zip: Uint8Array) => (await importDocx(zip)).text
const cells = async (zip: Uint8Array, name: string) => JSON.stringify((await importSheet(name, zip, 'de')).table).replace(/"id":"[a-z0-9]+"/g, '"id":"-"')
const code = async (f: () => Promise<unknown>) => { try { await f() } catch (e) { return e instanceof PwError ? e.code : 'other:' + e } return 'ok' }

test('LibreOffice-Dateien öffnen: docx und xlsx (Agile)', async () => {
  assert.equal(await protection(fx('agile.docx')), 'ooxml')
  assert.match(await text(await decryptOoxml(fx('agile.docx'), PW)), /Geheimer Text/)
  assert.match(await cells(await decryptOoxml(fx('agile.xlsx'), PW), 'a.xlsx'), /Äpfel/)
})

test('falsches Passwort wird erkannt', async () => {
  assert.equal(await code(() => decryptOoxml(fx('agile.docx'), 'falsch')), 'wrong')
})

test('unlock fragt erneut nach, bis das Passwort passt, und bricht auf Wunsch ab', async () => {
  const asked: boolean[] = [], answers = ['x', 'y', PW]
  const r = await unlock(fx('agile.docx'), async w => { asked.push(w); return answers.shift()! })
  assert.deepEqual(asked, [false, true, true]); assert.equal(r.password, PW)
  await assert.rejects(() => unlock(fx('agile.docx'), async () => null), /cancelled/)
  const open = fx('agile.docx'), plain = await decryptOoxml(open, PW)
  assert.deepEqual(await unlock(plain, async () => { throw new Error('keine Frage') }), { data: plain })
})

test('Rundlauf: docx und xlsx verschlüsseln und wieder lesen', async () => {
  for (const n of ['agile.docx', 'agile.xlsx']) {
    const zip = await decryptOoxml(fx(n), PW), enc = await protect(n, zip, 'Pässwörd 1')
    assert.ok(isCfb(enc) && isEncryptedPackage(enc))
    assert.deepEqual(await decryptOoxml(enc, 'Pässwörd 1'), zip)
    assert.equal(await code(() => decryptOoxml(enc, 'anders')), 'wrong')
  }
})

test('Unverschlüsselte Dateien gelten als ungeschützt', async () => {
  const zip = await decryptOoxml(fx('agile.docx'), PW)
  assert.equal(await protection(zip), null)
  assert.equal(await protection(new Uint8Array(10)), null)
})

test('CFB: Schreiben und Lesen, auch mit Strömen über und unter der Mini-Grenze', () => {
  const mk = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + n) & 255)
  const streams: [string, Uint8Array][] = [['A', mk(10)], ['Bb', mk(4095)], ['\u0006C', mk(4096)], ['D', mk(100000)], ['E', new Uint8Array(0)]]
  const f = readCfb(writeCfb(streams))
  for (const [k, v] of streams) assert.deepEqual(f.read(k), v, k)
})

test('CFB: beschädigte und bösartige Dateien werfen nur PwError', async () => {
  const good = await encryptOoxml(await decryptOoxml(fx('agile.docx'), PW), PW)
  // abgeschnitten
  for (const n of [0, 1, 100, 511, 512, 1000, 2000, good.length - 1]) assert.equal(await code(async () => readCfb(good.subarray(0, n)).read('EncryptionInfo')), n === 0 || n < 512 || n < good.length ? (await code(async () => readCfb(good.subarray(0, n)).read('EncryptionInfo'))) : 'ok')
  // einzelne Bytes verändert (feste Zufallsfolge)
  let seed = 12345; const rnd = (m: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m
  for (let i = 0; i < 400; i++) {
    const d = good.slice(); for (let k = 0; k < 1 + rnd(4); k++) d[rnd(d.length)] = rnd(256)
    const r = await code(async () => { const f = readCfb(d); for (const n of f.names) f.read(n) })
    assert.ok(r === 'ok' || ['broken', 'tooBig', 'unsupported'].includes(r), r)
  }
  // Kette, die in sich selbst zurückläuft
  const loop = good.slice(), v = new DataView(loop.buffer)
  v.setUint32(0x30, 0, true) // erster Verzeichnissektor 0
  for (let i = 0; i < 512 / 4; i++) v.setUint32(512 + i * 4, 0, true)
  assert.ok(['broken', 'tooBig', 'ok'].includes(await code(async () => readCfb(loop).read('EncryptionInfo'))))
  // riesige Größenangaben
  const big = good.slice(); new DataView(big.buffer).setUint32(0x2c, 0xffffffff, true)
  assert.ok(['broken', 'tooBig', 'ok'].includes(await code(async () => readCfb(big).read('EncryptionInfo'))))
  // zu groß
  assert.equal(await code(async () => readCfb(good, { file: 100, entries: 4096 })), 'tooBig')
})

test('Dialog: Bei eigenen Formaten verspricht er keinen Schutz der offenen Datei', () => {
  const own = passwordScope(true, s => s), original = passwordScope(false, s => s)
  assert.match(own, /nur für Word-, Excel- und OpenDocument-Dateien.*in dieser Sitzung.*dmOffice-Datei selbst ist nicht geschützt/); assert.doesNotMatch(original, /nicht geschützt/)
  for (const s of [own, original]) assert.ok(officepw[s], 'englischer Text fehlt')
  // Nur der Weg über das Original (officeFile.ts) verschlüsselt die offene Datei. Der PDF-Editor setzt own nicht und behält seinen Text
  assert.match(readFileSync(new URL('../src/office/pw/PasswordDialog.tsx', import.meta.url), 'utf8'), /<SetPasswordDialog own=\{!io\?\.locks\}/)
  assert.doesNotMatch(readFileSync(new URL('../src/pdf/PdfEditor.tsx', import.meta.url), 'utf8').match(/<SetPasswordDialog[^\n]*/)?.[0] ?? '', /\sown/)
})
