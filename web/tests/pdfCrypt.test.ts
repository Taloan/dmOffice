// [feature:pdfprotect]
// PDF-Passwortschutz: Hin- und Rückweg aller Verfahren, Gegenprobe mit pdf.js, Sonderfälle der Dateistruktur
import assert from 'node:assert/strict'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { describe, it } from 'node:test'
import { decodePDFRawStream, PDFArray, PDFContext, PDFDict, PDFDocument, PDFHexString, PDFName, PDFObject, PDFRawStream, PDFRef, PDFString, StandardFonts } from 'pdf-lib'
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PwError } from '../src/office/pw/errors.ts'
import { aes128, decryptPdf, encryptPdf, isEncrypted, md5, type Protection, rc4, reencryptPdf } from '../src/pdf/crypt.ts'
import { sealedIO } from '../src/pdf/sealed.ts'
import { cpuMs } from './cputime.ts'

const N = PDFName.of, hex = (b: Uint8Array) => Buffer.from(b).toString('hex'), raw = (b: Uint8Array) => Buffer.from(b).toString('latin1')
const cat = (...p: (Uint8Array | string)[]) => new Uint8Array(Buffer.concat(p.map(x => typeof x === 'string' ? Buffer.from(x, 'latin1') : x)))
const code = (c: string) => (e: unknown) => e instanceof PwError && e.code === c
const WORD = 'Geheimwort', TITLE = 'Titel (mit) \\ Umlaut äöü €'
const XMP = '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/">Metadatenwort</x:xmpmeta><?xpacket end="w"?>'

/** Beispiel mit Text, Titel, Anhang, Metadaten, leeren Werten und einer Unterschrift */
async function sample(objectStreams = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), c = doc.context
  const page = doc.addPage([400, 300]); page.drawText(WORD, { x: 50, y: 200, size: 20, font })
  doc.setTitle(TITLE); doc.setSubject('Betreffwort')
  await doc.attach(new TextEncoder().encode('Anhangwort'), 'anhang.txt')
  doc.catalog.set(N('Metadata'), c.register(c.stream(XMP, { Type: 'Metadata', Subtype: 'XML' })))
  doc.catalog.set(N('Probe'), c.obj({ Leer: PDFString.of(''), Liste: [[PDFString.of('tief\\\r\ner Wert\\051')], PDFHexString.of('41 42\n4')], Strom: c.register(c.stream('')), Lose: c.register(PDFString.of('Losewort')) }))
  doc.catalog.set(N('Sig'), c.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3], Contents: PDFHexString.of('c0ffee'), Reason: PDFString.of('Grundwort') }))
  return doc.save({ useObjectStreams: objectStreams })
}
/** Alle vergleichbaren Werte einer offenen Datei */
async function facts(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), look = doc.context.lookup.bind(doc.context) as (o?: PDFObject) => PDFObject | undefined
  const p = doc.catalog.lookup(N('Probe'), PDFDict), l = p.lookup(N('Liste'), PDFArray), s = (o?: PDFObject) => raw((look(o) as PDFString).asBytes())
  const at = doc.catalog.lookup(N('Names'), PDFDict).lookup(N('EmbeddedFiles'), PDFDict).lookup(N('Names'), PDFArray).lookup(1, PDFDict).lookup(N('EF'), PDFDict).lookup(N('F')) as PDFRawStream
  const sig = doc.catalog.lookup(N('Sig'), PDFDict)
  return {
    title: doc.getTitle(), subject: doc.getSubject(), leer: s(p.get(N('Leer'))), tief: s((l.lookup(0) as PDFArray).get(0)), hexa: s(l.get(1)), lose: s(p.get(N('Lose'))), strom: (p.lookup(N('Strom')) as PDFRawStream).contents.length,
    anhang: raw(decodePDFRawStream(at).decode()), meta: raw(decodePDFRawStream(doc.catalog.lookup(N('Metadata')) as PDFRawStream).decode()), sig: s(sig.get(N('Contents'))), grund: s(sig.get(N('Reason'))),
  }
}
const FACTS = { title: TITLE, subject: 'Betreffwort', leer: '', tief: 'tiefer Wert)', hexa: 'AB@', lose: 'Losewort', strom: 0, anhang: 'Anhangwort', meta: XMP, sig: '\xc0\xff\xee', grund: 'Grundwort' }

const quiet = { verbosity: 0, useSystemFonts: false, isEvalSupported: false }
async function withJs<T>(bytes: Uint8Array, password: string | undefined, run: (d: PDFDocumentProxy) => Promise<T>): Promise<T> {
  const task = getDocument({ data: bytes.slice(), password, ...quiet })
  try { return await run(await task.promise) } finally { await task.destroy() }
}
/** Unabhängiger Leser: Text, Titel und Anhang */
const viaJs = (bytes: Uint8Array, password?: string) => withJs(bytes, password, async d => {
  const t = await (await d.getPage(1)).getTextContent(), info = (await d.getMetadata()).info as Record<string, unknown>
  const att = await d.getAttachments() as Record<string, { content: Uint8Array }> | null
  return { text: t.items.map(i => 'str' in i ? i.str : '').join(''), title: info.Title, anhang: att ? raw(Object.values(att)[0].content) : undefined }
})
const JS = { text: WORD, title: TITLE, anhang: 'Anhangwort' }
const needsPassword = (e: unknown) => (e as Error).name === 'PasswordException'
/** Kein Wort des Beispiels steht noch lesbar in der Datei (roh, entpackt, als Hexzahlen, als UTF-16) */
function hidden(bytes: Uint8Array, except: string[] = []) {
  const all = raw(bytes).toLowerCase()
  for (const w of [WORD, 'Betreffwort', 'Losewort', 'Anhangwort', 'Metadatenwort', 'Grundwort', 'anhang.txt'].filter(x => !except.includes(x))) {
    const l = Buffer.from(w, 'latin1'), u = Buffer.from(w, 'utf16le').swap16()
    for (const x of [w.toLowerCase(), l.toString('hex'), raw(u).toLowerCase(), u.toString('hex')]) assert.ok(!all.includes(x), w)
  }
}

// ---- Schutz nach alten Verfahren, unabhängig vom Baustein nach der Norm gerechnet (MD5 aus Node)
const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')
const nmd5 = (...p: Uint8Array[]) => createHash('md5').update(Buffer.concat(p)).digest()
const pad = (s: string) => Buffer.concat([Buffer.from(s, 'latin1'), PAD]).subarray(0, 32)
interface Old { v: number; r: number; bits: number; user: string; owner: string; p?: number; id?: Uint8Array; more?: string; meta?: boolean }
function legacy(o: Old): Protection {
  const n = o.bits / 8, P = o.p ?? -4, id = o.id ?? randomBytes(16), le = Buffer.alloc(4); le.writeInt32LE(P)
  let ok = nmd5(pad(o.owner)); if (o.r > 2) for (let i = 0; i < 50; i++) ok = nmd5(ok)
  let O: Uint8Array = pad(o.user); for (let i = 0; i < (o.r > 2 ? 20 : 1); i++) O = rc4(ok.subarray(0, n).map(b => b ^ i), O)
  let k = nmd5(pad(o.user), O, le, id, o.r >= 4 && o.meta === false ? Buffer.from('ffffffff', 'hex') : Buffer.alloc(0))
  if (o.r > 2) for (let i = 0; i < 50; i++) k = nmd5(k.subarray(0, n))
  k = k.subarray(0, n)
  let U: Uint8Array = o.r > 2 ? nmd5(PAD, id) : PAD; for (let i = 0; i < (o.r > 2 ? 20 : 1); i++) U = rc4(k.map(b => b ^ i), U)
  return protection(`/Filter /Standard /V ${o.v} /R ${o.r} /Length ${o.bits} /P ${P} /O <${hex(O)}> /U <${hex(U).padEnd(64, '0')}> ${o.meta === false ? '/EncryptMetadata false' : ''} ${o.more ?? ''}`, k, id)
}
/** R5 (Adobes Zwischenstand): einfaches SHA-256 */
function r5(user: string, owner: string): Protection {
  const sha = (...p: Uint8Array[]) => createHash('sha256').update(Buffer.concat(p)).digest(), key = randomBytes(32), s = [0, 1, 2, 3].map(() => randomBytes(8)), u = Buffer.from(user), o = Buffer.from(owner)
  const wrap = (k: Uint8Array) => { const c = createCipheriv('aes-256-cbc', k, Buffer.alloc(16)); c.setAutoPadding(false); return Buffer.concat([c.update(key), c.final()]) }
  const perms = createCipheriv('aes-256-ecb', key, null); perms.setAutoPadding(false)
  const U = Buffer.concat([sha(u, s[0]), s[0], s[1]]), O = Buffer.concat([sha(o, s[2], U), s[2], s[3]])
  return protection(`/Filter /Standard /V 5 /R 5 /Length 256 /P -4 /U <${hex(U)}> /O <${hex(O)}> /UE <${hex(wrap(sha(u, s[1])))}> /OE <${hex(wrap(sha(o, s[3], U)))}> /Perms <${hex(perms.update(Buffer.from('fcffffffffffffff5461646201020304', 'hex')))}> /CF <</StdCF <</CFM /AESV3 /AuthEvent /DocOpen /Length 32>>>> /StmF /StdCF /StrF /StdCF`, key, randomBytes(16))
}
/** Wörterbuch aus Text, gelesen über pdf-lib */
function protection(dict: string, key: Uint8Array, id: Uint8Array): Protection {
  const c = PDFContext.create(), d = c.obj({})
  const re = /\s*(?:\/([\w.]+)|<<|>>|<([0-9a-f]*)>|(-?\d+)|(true|false))/gy, tok = [...dict.matchAll(re)]
  let i = 0
  const value = (): PDFObject => { const t = tok[i++]; if (t[0].trim() === '<<') { const x = c.obj({}); while (tok[i][0].trim() !== '>>') x.set(N(tok[i++][1]), value()); i++; return x } return t[1] ? N(t[1]) : t[2] !== undefined ? PDFHexString.of(t[2]) : t[3] ? c.obj(Number(t[3])) : c.obj(t[4] === 'true') }
  while (i < tok.length) d.set(N(tok[i++][1]), value())
  return { dict: d, key: new Uint8Array(key), id: new Uint8Array(id), owner: true, modify: true, open: false, method: '' }
}
const CF = (cfm: string, len: string) => `/CF <</StdCF <</CFM /${cfm} /AuthEvent /DocOpen /Length ${len}>>>> /StmF /StdCF /StrF /StdCF`

describe('PDF: Prüfwerte', () => {
  it('MD5 (RFC 1321) und längere Eingaben gegen Node', () => {
    for (const [s, h] of [['', 'd41d8cd98f00b204e9800998ecf8427e'], ['a', '0cc175b9c0f1b6a831c399e269772661'], ['abc', '900150983cd24fb0d6963f7d28e17f72'], ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
      ['12345678901234567890123456789012345678901234567890123456789012345678901234567890', '57edf4a22be3c955ac49da2e2107b67a']]) assert.equal(hex(md5(Buffer.from(s))), h)
    for (const n of [55, 56, 57, 63, 64, 65, 119, 120, 1000]) { const d = randomBytes(n); assert.equal(hex(md5(d)), hex(nmd5(d)), String(n)) }
  })
  it('RC4 (bekannte Werte, RFC 6229)', () => {
    for (const [k, p, c] of [['Key', 'Plaintext', 'bbf316e8d940af0ad3'], ['Wiki', 'pedia', '1021bf0420'], ['Secret', 'Attack at dawn', '45a01f645fc35b383552544b9bf5']]) assert.equal(hex(rc4(Buffer.from(k), Buffer.from(p))), c)
    assert.equal(hex(rc4(Uint8Array.of(1, 2, 3, 4, 5), new Uint8Array(16))), 'b2396305f03dc027ccc3524a0a1118a8')
  })
  it('AES-128 (FIPS 197) und CBC gegen Node, beide Richtungen', () => {
    const h = (s: string) => new Uint8Array(Buffer.from(s, 'hex')), zero = new Uint8Array(16)
    assert.equal(hex(aes128(h('000102030405060708090a0b0c0d0e0f'), zero, h('00112233445566778899aabbccddeeff'), true)), '69c4e0d86a7b0430d8cdb78070b4c55a')
    for (let i = 0; i < 200; i++) {
      const key = new Uint8Array(randomBytes(16)), iv = new Uint8Array(randomBytes(16)), d = new Uint8Array(randomBytes(16 * (i % 9))), c = createCipheriv('aes-128-cbc', key, iv); c.setAutoPadding(false)
      const x = aes128(key, iv, d, true); assert.equal(hex(x), hex(Buffer.concat([c.update(d), c.final()]))); assert.equal(hex(aes128(key, iv, x, false)), hex(d))
    }
  })
})

describe('PDF: AES-256 (V5/R6)', () => {
  for (const os of [false, true]) it('schützen, gegenprüfen, öffnen' + (os ? ' (Quelle mit Objektströmen)' : ''), async () => {
    const plain = await sample(os), enc = await encryptPdf(plain, 'kennwort-1')
    assert.ok(!isEncrypted(plain)); assert.ok(isEncrypted(enc)); hidden(enc)
    assert.match(raw(enc), /\/ADBE\s*<<\s*\/BaseVersion \/1\.7\s*\/ExtensionLevel 8/); assert.match(raw(enc), /\/ID \[/)
    assert.deepEqual(await viaJs(enc, 'kennwort-1'), JS)
    await assert.rejects(viaJs(enc), needsPassword); await assert.rejects(viaJs(enc, 'falsch'), needsPassword)
    const { data, prot } = await decryptPdf(enc, 'kennwort-1')
    assert.ok(!isEncrypted(data)); assert.deepEqual(await facts(data), FACTS); assert.deepEqual(await viaJs(data), JS)
    assert.deepEqual([prot.owner, prot.modify, prot.open, prot.method, prot.key.length], [true, true, false, 'AES-256', 32])
    for (const w of ['', 'falsch', 'Kennwort-1']) await assert.rejects(decryptPdf(enc, w), code('wrong'))
    assert.deepEqual(await withJs(enc, 'kennwort-1', d => d.getPermissions()), [4, 8, 16, 32, 256, 512, 1024, 2048]) // alle Rechte
  })
  it('Umlaute, Normalform, Sonderleerzeichen und die Grenze von 127 Byte', async () => {
    const plain = await sample(), pw = 'Grüße\u00a0№1', enc = await encryptPdf(plain, pw)
    for (const p of [pw, pw.normalize('NFD'), 'Grüße No1', 'Grü\u00adße No1']) await decryptPdf(enc, p)
    assert.equal((await viaJs(enc, 'Grüße No1')).text, WORD) // nach SASLprep steht genau das in der Datei
    await assert.rejects(decryptPdf(enc, 'Grusse No1'), code('wrong'))
    const long = await encryptPdf(plain, 'ä'.repeat(100))
    assert.equal((await viaJs(long, 'ä'.repeat(100))).text, WORD); await decryptPdf(long, 'ä'.repeat(64)); await assert.rejects(decryptPdf(long, 'ä'.repeat(63)), code('wrong'))
  })
  it('leeres Passwort und schon geschützte Dateien werden abgelehnt', async () => {
    const plain = await sample()
    await assert.rejects(encryptPdf(plain, ''), code('wrong')); await assert.rejects(encryptPdf(plain, '\u00ad'), code('wrong'))
    await assert.rejects(encryptPdf(await encryptPdf(plain, 'a'), 'b'), code('unsupported'))
  })
  it('nach dem Bearbeiten mit demselben Schutz speichern', async () => {
    const { data, prot } = await decryptPdf(await encryptPdf(await sample(), 'kennwort-1'), 'kennwort-1')
    const doc = await PDFDocument.load(data); doc.setTitle('Neuer Titel'); doc.addPage()
    const again = await reencryptPdf(await doc.save(), prot)
    assert.deepEqual(await viaJs(again, 'kennwort-1'), { ...JS, title: 'Neuer Titel' }); hidden(again)
    const back = await decryptPdf(again, 'kennwort-1')
    assert.deepEqual(back.prot.key, prot.key); assert.deepEqual(back.prot.id, prot.id); assert.equal(String(back.prot.dict), String(prot.dict))
  })
})

describe('PDF: ältere Verfahren', () => {
  const cases: [string, () => Protection, string][] = [
    ['V1/R2 RC4 40', () => legacy({ v: 1, r: 2, bits: 40, user: 'nutzer', owner: 'besitzer' }), 'RC4-40'],
    ['V2/R3 RC4 40', () => legacy({ v: 2, r: 3, bits: 40, user: 'nutzer', owner: 'besitzer' }), 'RC4-40'],
    ['V2/R3 RC4 80', () => legacy({ v: 2, r: 3, bits: 80, user: 'nutzer', owner: 'besitzer' }), 'RC4-80'],
    ['V2/R3 RC4 128', () => legacy({ v: 2, r: 3, bits: 128, user: 'nutzer', owner: 'besitzer' }), 'RC4-128'],
    ['V4/R4 RC4 128', () => legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'besitzer', more: CF('V2', '16') }), 'RC4-128'],
    ['V4/R4 AES 128', () => legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'besitzer', more: CF('AESV2', '16') }), 'AES-128'],
    ['V5/R5 AES 256', () => r5('nutzer', 'besitzer'), 'AES-256'],
  ]
  for (const [name, make, method] of cases) it(name + ': Benutzer- und Besitzerpasswort', async () => {
    const plain = await sample(true), enc = await reencryptPdf(plain, make())
    hidden(enc); assert.ok(isEncrypted(enc))
    for (const pw of ['nutzer', 'besitzer']) {
      assert.deepEqual(await viaJs(enc, pw), JS)
      const { data, prot } = await decryptPdf(enc, pw)
      assert.deepEqual(await facts(data), FACTS); assert.deepEqual([prot.owner, prot.open, prot.method], [pw === 'besitzer', false, method])
    }
    await assert.rejects(viaJs(enc), needsPassword); await assert.rejects(viaJs(enc, 'falsch'), needsPassword)
    for (const w of ['', 'falsch']) await assert.rejects(decryptPdf(enc, w), code('wrong'))
  })
  it('Umlaut im alten Passwort (PDFDocEncoding, daneben UTF-8)', async () => {
    const plain = await sample(), make = (user: string) => reencryptPdf(plain, legacy({ v: 2, r: 3, bits: 128, user, owner: 'x' }))
    const doc = await make('sch\xf6n\xa0'); assert.equal((await viaJs(doc, 'sch\xf6n\xa0')).text, WORD); await decryptPdf(doc, 'schön€') // € ist in PDFDocEncoding A0
    await decryptPdf(await make(raw(Buffer.from('schön'))), 'schön')
  })
  it('nur Rechte beschränkt: öffnet ohne Passwort, Ändern nur mit Besitzerpasswort', async () => {
    const enc = await reencryptPdf(await sample(), legacy({ v: 4, r: 4, bits: 128, user: '', owner: 'besitzer', p: -44, more: CF('AESV2', '16') }))
    const a = await decryptPdf(enc, ''), b = await decryptPdf(enc, 'besitzer')
    assert.deepEqual([a.prot.open, a.prot.owner, a.prot.modify], [true, false, false]); assert.deepEqual([b.prot.open, b.prot.owner, b.prot.modify], [true, true, true])
    const again = await reencryptPdf(a.data, a.prot)
    assert.deepEqual(await viaJs(again), JS); assert.deepEqual(await withJs(again, undefined, d => d.getPermissions()), await withJs(enc, undefined, d => d.getPermissions()))
  })
  it('offene Metadaten (EncryptMetadata false) bleiben offen, der Rest nicht', async () => {
    const enc = await reencryptPdf(await sample(), legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'besitzer', meta: false, more: CF('AESV2', '16') }))
    assert.ok(raw(enc).includes('Metadatenwort')); hidden(enc, ['Metadatenwort']); assert.match(raw(enc), /\/Name \/Identity/)
    assert.deepEqual(await viaJs(enc, 'nutzer'), JS)
    const { data } = await decryptPdf(enc, 'nutzer'); assert.deepEqual(await facts(data), FACTS); assert.ok(!raw(data).includes('/Crypt'))
  })
  it('Identity für Zeichenketten; eigenes Verfahren nur für Anhänge', async () => {
    const cf = CF('AESV2', '16'), before = await facts(await sample()) // Zeichenketten bleiben hier in ihrer Schreibweise stehen
    const strings = await reencryptPdf(await sample(), legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'b', more: cf.replace('/StrF /StdCF', '/StrF /Identity') }))
    assert.ok(raw(strings).includes('Grundwort') && !raw(strings).includes('Metadatenwort')); assert.deepEqual(await viaJs(strings, 'nutzer'), JS); assert.deepEqual(await facts((await decryptPdf(strings, 'nutzer')).data), before)
    const files = await reencryptPdf(await sample(), legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'b', more: cf.replace(/\/StmF.*/, '/StmF /Identity /StrF /Identity /EFF /StdCF') }))
    assert.ok(raw(files).includes('Metadatenwort')); const r = await decryptPdf(files, 'nutzer'); assert.deepEqual(await facts(r.data), before); assert.equal(r.prot.method, 'AES-128')
    hidden(files, [WORD, 'Betreffwort', 'Losewort', 'Metadatenwort', 'Grundwort', 'anhang.txt'])
  })
  it('fremde Verfahren und kaputte Angaben', async () => {
    const enc = raw(await reencryptPdf(await sample(), legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'b', more: CF('AESV2', '16') })))
    const change = (a: string, b: string) => { assert.ok(enc.includes(a), a); return decryptPdf(cat(enc.replace(a, b)), 'nutzer') }
    await assert.rejects(change('/Filter /Standard', '/Filter /Fremderx'), code('unsupported')); await assert.rejects(change('/V 4', '/V 6'), code('unsupported')); await assert.rejects(change('/CFM /AESV2', '/CFM /AESV9'), code('unsupported'))
    await assert.rejects(change('/O <', '/X <'), code('broken'))
    await assert.rejects(decryptPdf(await sample(), 'x'), code('broken')); await assert.rejects(decryptPdf(cat('kein PDF'), 'x'), code('broken')); await assert.rejects(encryptPdf(cat('kein PDF'), 'x'), code('broken'))
  })
})

/** Von Hand gebaute Datei: XRef- und Objektströme, verschlüsselt nur mit Node-Mitteln; danach eine angehängte Änderung */
async function byHand(tailByte?: number): Promise<{ first: Uint8Array; second: Uint8Array }> {
  const { prot } = await decryptPdf(await encryptPdf(await sample(), 'kennwort-1'), 'kennwort-1')
  const aes = (d: string, end?: number) => { for (;;) { const iv = randomBytes(16), c = createCipheriv('aes-256-cbc', prot.key, iv), x = Buffer.concat([iv, c.update(d, 'latin1'), c.final()]); if (end === undefined || x[x.length - 1] === end) return x } }
  let out: Uint8Array = cat('%PDF-2.0\n%\xff\xff\xff\xff\n'), prev = -1
  const at = new Map<number, [number, number, number]>([[0, [0, 0, 65535]]])
  const obj = (n: number, ...body: (Uint8Array | string)[]) => { at.set(n, [1, out.length, 0]); out = cat(out, `${n} 0 obj\n`, ...body, '\nendobj\n') }
  const pack = (n: number, objs: [number, string][]) => {
    let head = '', body = ''; objs.forEach(([k, s], i) => { head += `${k} ${body.length} `; body += s + '\n'; at.set(k, [2, n, i]) })
    const d = aes(head + body); obj(n, `<</Type /ObjStm /N ${objs.length} /First ${head.length} /Length ${d.length}>>\nstream\n`, d, '\nendstream')
  }
  const xref = (n: number, info: number) => {
    const start = out.length; at.set(n, [1, start, 0])
    const nums = [...at.keys()].sort((a, b) => a - b), rows = Buffer.concat(nums.map(k => { const [t, a, g] = at.get(k)!, b = Buffer.alloc(7); b[0] = t; b.writeUInt32BE(a, 1); b.writeUInt16BE(g, 5); return b }))
    out = cat(out, `${n} 0 obj\n<</Type /XRef /Size 30 /W [1 4 2] /Index [${nums.map(k => k + ' 1').join(' ')}] /Root 1 0 R /Info ${info} 0 R /Encrypt 9 0 R /ID [<${hex(prot.id)}> <${hex(prot.id)}>] ${prev < 0 ? '' : '/Prev ' + prev} /Length ${rows.length}>>\nstream\n`, rows, `\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`)
    prev = start; at.clear()
  }
  const text = 'BT /F1 20 Tf 50 200 Td (Ströme) Tj ET', content = aes(text, tailByte)
  pack(10, [[1, '<</Type /Catalog /Pages 2 0 R>>'], [2, '<</Type /Pages /Kids [3 0 R] /Count 1>>'], [3, '<</Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 5 0 R /Resources <</Font <</F1 4 0 R>>>>>>'], [4, '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding>>'], [7, '<</Title (Alt)>>']])
  obj(5, '<</Length 6 0 R>>\nstream\n', content, '\nendstream'); obj(6, String(content.length)); obj(9, String(prot.dict))
  xref(11, 7)
  const first = out
  pack(12, [[7, '<</Title (Neu)>>']]); xref(13, 7)
  return { first, second: out }
}

describe('PDF: Dateistruktur', () => {
  it('Objektströme und angehängte Änderung', async () => {
    const { first, second } = await byHand()
    for (const [b, title] of [[first, 'Alt'], [second, 'Neu']] as const) {
      assert.ok(isEncrypted(b)); assert.equal((await viaJs(b, 'kennwort-1')).title, title)
      const { data } = await decryptPdf(b, 'kennwort-1'), r = await viaJs(data)
      assert.deepEqual([r.text, r.title], ['Ströme', title]); assert.equal((await PDFDocument.load(data)).getTitle(), title); assert.ok(!raw(data).includes('/ObjStm'))
    }
  })
  it('Strom mit Länge als Verweis, dessen letztes Byte wie ein Zeilenende aussieht', async () => {
    for (const end of [0x0d, 0x0a]) { const { first } = await byHand(end); assert.equal((await viaJs((await decryptPdf(first, 'kennwort-1')).data)).text, 'Ströme') }
  })
  it('Änderung, die pdf.js verschlüsselt angehängt hat', async () => {
    for (const make of [(p: Uint8Array) => encryptPdf(p, 'nutzer'), (p: Uint8Array) => reencryptPdf(p, legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'b', more: CF('AESV2', '16') })), (p: Uint8Array) => reencryptPdf(p, legacy({ v: 2, r: 3, bits: 128, user: 'nutzer', owner: 'b' }))]) {
      const doc = await PDFDocument.load(await sample()); doc.getForm().createTextField('feld').addToPage(doc.getPage(0), { x: 50, y: 50, width: 100, height: 20 })
      const enc = await make(await doc.save())
      const changed = await withJs(enc, 'nutzer', async d => { const a = (await (await d.getPage(1)).getAnnotations()).find(x => x.fieldName === 'feld'); d.annotationStorage.setValue(a.id, { value: 'Feldwort äöü' }); return new Uint8Array(await d.saveDocument()) })
      assert.ok(changed.length > enc.length); assert.ok(isEncrypted(changed)); assert.ok(!raw(changed).includes('Feldwort'))
      const { data } = await decryptPdf(changed, 'nutzer')
      assert.equal((await PDFDocument.load(data)).getForm().getTextField('feld').getText(), 'Feldwort äöü'); assert.deepEqual(await facts(data), FACTS)
    }
  })
  it('isEncrypted ohne Fehlalarm und auch bei kaputten Verweisen', async () => {
    const doc = await PDFDocument.create(), c = doc.context; doc.addPage()
    // geschützte Datei unverpackt im Anhang, dazu das Wort im Text
    c.register(c.stream(await encryptPdf(await sample(), 'x'))); doc.setTitle('trailer <</Encrypt 5 0 R>> /EncryptMetadata')
    for (const useObjectStreams of [false, true]) { const b = await doc.save({ useObjectStreams }); assert.equal(isEncrypted(b), false); assert.equal(isEncrypted(cat('Müll davor\n', b)), false) }
    const enc = await encryptPdf(await sample(), 'x'), { second } = await byHand()
    for (const b of [enc, second]) { assert.ok(isEncrypted(cat('Müll davor\n', b))); assert.ok(isEncrypted(cat(raw(b).replace(/startxref\n\d+/g, 'startxref\n3')))) }
    for (const b of [new Uint8Array(0), cat('startxref'), cat('%PDF-1.7\nstartxref\n0\n%%EOF')]) assert.equal(isEncrypted(b), false)
  })
  it('zweite Generation einer Objektnummer und leeres Objekt', async () => {
    const b = cat('%PDF-1.7\n1 0 obj <</Type /Catalog /Pages 2 0 R /A 4 1 R /B 5 0 R>> endobj\n2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 9 9]>> endobj\n4 0 obj (alt) endobj\n5 0 obj\nendobj\ntrailer <</Root 1 0 R /Size 6>>\n4 1 obj (neu) endobj\ntrailer <</Root 1 0 R /Size 6>>\n')
    for (const prot of [undefined, legacy({ v: 2, r: 3, bits: 128, user: 'x', owner: 'y' })]) {
      const d = await PDFDocument.load((await decryptPdf(await (prot ? reencryptPdf(b, prot) : encryptPdf(b, 'x')), 'x')).data)
      assert.equal(d.catalog.lookup(N('A'), PDFString, PDFHexString).decodeText(), 'neu'); assert.equal(d.context.lookup(PDFRef.of(4)), undefined); assert.equal(d.catalog.lookup(N('B')), undefined)
    }
  })
  it('eingebettetes PDF mit „endstream“ und eigenen Objekten, Länge als Verweis', async () => {
    const inner = 'kopf\nendstream\nendobj\n1 0 obj\n(FREMD)\nendobj\nstream ende', plain = raw(await sample()), at = plain.indexOf('\nxref\n')
    const enc = await encryptPdf(cat(plain.slice(0, at), `\n90 0 obj\n<</Length 91 0 R>>\nstream\n${inner}\nendstream\nendobj\n91 0 obj\n${inner.length}\nendobj`, plain.slice(at)), 'x')
    assert.deepEqual(await viaJs(enc, 'x'), JS); const { data } = await decryptPdf(enc, 'x'); assert.ok(raw(data).includes(inner)); assert.deepEqual(await facts(data), FACTS)
  })
  it('kein Klartext: Info als Unsinn, Anmerkung mit ByteRange', async () => {
    const doc = await PDFDocument.load(await sample()); doc.catalog.set(N('Zettel'), doc.context.obj({ Type: 'Annot', Subtype: 'Text', ByteRange: [0, 1], Contents: PDFString.of('Notizwort') }))
    const plain = raw(await doc.save({ useObjectStreams: false }))
    for (const info of ['(Direktwort)', '[(Direktwort)]', '<</Title (Direktwort)>>']) { const enc = raw(await encryptPdf(cat(plain.replace(/\/Info \d+ 0 R/, '/Info ' + info)), 'x')); assert.ok(!enc.includes('Direktwort') && !enc.includes('Notizwort')) }
  })
  it('viele Zeichenketten in einem Objekt, Längen rund um die Blockgrenze', async () => {
    const doc = await PDFDocument.create(), c = doc.context, values = Array.from({ length: 12000 }, (_, i) => 'x'.repeat(i === 7 ? 5000 : i % 50)); doc.addPage(); doc.catalog.set(N('L'), c.obj(values.map(v => PDFString.of(v))))
    const b = await doc.save({ useObjectStreams: false })
    for (const prot of [undefined, r5('x', 'y'), legacy({ v: 4, r: 4, bits: 128, user: 'x', owner: 'y', more: CF('AESV2', '16') }), legacy({ v: 2, r: 3, bits: 128, user: 'x', owner: 'y' })]) {
      const enc = await (prot ? reencryptPdf(b, prot) : encryptPdf(b, 'x')), list = (await PDFDocument.load((await decryptPdf(enc, 'x')).data)).catalog.lookup(N('L'), PDFArray)
      assert.deepEqual(list.asArray().map(o => raw((o as PDFHexString).asBytes())), values)
      if (prot && prot.key.length < 32 && !raw(enc).includes('AESV2')) continue
      const ivs = [...raw(enc).matchAll(/<([0-9a-f]{64,})>/g)].map(m => m[1].slice(0, 32)); assert.ok(ivs.length >= 12000); assert.equal(new Set(ivs).size, ivs.length) // jeder Wert mit eigenem IV
    }
  })
  it('von PDFium offen geschriebene Metadaten bleiben lesbar', async () => {
    const plain = await sample(), prot = legacy({ v: 4, r: 4, bits: 128, user: 'nutzer', owner: 'b', more: CF('AESV2', '16') }), enc = raw(await reencryptPdf(plain, prot))
    const m = /(\/Subtype \/XML[^>]*?\/Length )(\d+)([^>]*>>\s*stream\n)/.exec(enc)!, from = m.index + m[0].length
    const open = cat(enc.slice(0, m.index), m[1] + XMP.length + m[3], XMP, enc.slice(from + Number(m[2])))
    assert.deepEqual(await facts((await decryptPdf(open, 'nutzer')).data), FACTS)
  })
  it('Verfahren nur am Strom oder nur über Objektströme: beim Speichern bleibt alles geschützt', async () => {
    const { prot } = await decryptPdf(await encryptPdf(await sample(), 'x'), 'x'), dict = String(prot.dict), id = hex(prot.id)
    const aes = (d: string) => { const iv = randomBytes(16), c = createCipheriv('aes-256-cbc', prot.key, iv); return Buffer.concat([iv, c.update(d, 'latin1'), c.final()]) }
    const file = (enc: string, body: (Uint8Array | string)[]) => cat('%PDF-1.7\n1 0 obj\n<</Type /Catalog /Pages 2 0 R /A 8 0 R>>\nendobj\n2 0 obj\n<</Type /Pages /Kids [3 0 R] /Count 1>>\nendobj\n3 0 obj\n<</Type /Page /Parent 2 0 R /MediaBox [0 0 9 9]>>\nendobj\n', ...body, `\n9 0 obj\n${enc}\nendobj\ntrailer\n<</Root 1 0 R /Size 10 /Encrypt 9 0 R /ID [<${id}> <${id}>]>>\n`)
    const own = aes('Stromwort'), pack = aes('8 0 (Packwort)')
    const a = file(dict.replace('/StmF /StdCF', '/StmF /Identity').replace('/StrF /StdCF', '/StrF /Identity'), [`8 0 obj\n<</Length ${own.length} /Filter [/Crypt] /DecodeParms [<</Name /StdCF>>]>>\nstream\n`, own, '\nendstream\nendobj'])
    const b = file(dict.replace('/StrF /StdCF', '/StrF /Identity'), [`7 0 obj\n<</Type /ObjStm /N 1 /First 4 /Length ${pack.length}>>\nstream\n`, pack, '\nendstream\nendobj'])
    for (const [f, word] of [[a, 'Stromwort'], [b, 'Packwort']] as const) {
      const r = await decryptPdf(f, 'x'); assert.ok(raw(r.data).includes(word)); assert.equal(r.prot.method, 'AES-256')
      const again = await reencryptPdf(await (await PDFDocument.load(r.data)).save(), r.prot)
      assert.ok(!raw(again).includes(word) && !raw(again).includes(hex(cat(word)))); assert.ok(raw((await decryptPdf(again, 'x')).data).includes(word) || raw((await decryptPdf(again, 'x')).data).includes(hex(cat(word))))
    }
  })
  it('20 000 Zeichenketten bleiben zügig', async () => {
    const doc = await PDFDocument.create(), c = doc.context; doc.addPage()
    for (let i = 0; i < 20000; i++) c.register(c.obj({ T: PDFString.of('Wert ' + i) }))
    const b = await doc.save({ useObjectStreams: false })
    for (const make of [() => encryptPdf(b, 'x'), () => reencryptPdf(b, legacy({ v: 4, r: 4, bits: 128, user: 'x', owner: 'y', more: CF('AESV2', '16') })), () => reencryptPdf(b, legacy({ v: 2, r: 3, bits: 128, user: 'x', owner: 'y' }))]) {
      let best = Infinity // bis zu drei Versuche: nebenher laufende Tests sollen das Ergebnis nicht verfälschen
      for (let i = 0; i < 3 && best >= 9000; i++) { const t0 = cpuMs(), enc = await make(), t1 = cpuMs(); await decryptPdf(enc, 'x'); best = Math.min(best, Math.max(t1 - t0, cpuMs(t1))) }
      assert.ok(best < 9000, best.toFixed(0) + ' ms')
    }
  })
})

it('Jede PDF, die der Editor herausgibt, behält den Schutz der Datei', async () => {
  const plain = await sample(), out: Uint8Array[] = []
  let take: (() => Promise<Uint8Array>) | null = null
  const io = sealedIO({
    read: async () => ({ data: plain, etag: '1' }),
    write: async d => { out.push(d); return '2' },
    beside: async (_, d) => { out.push(d); return 'x' },
  }, d => encryptPdf(d, 'geheim'))
  await io.write(plain, '1')
  await io.beside('Kopie', plain)
  // [feature:pdfconvert]
  // „PDF aus Bildern“ in einen gewählten Ordner: geschützt wie die Datei; Ordner, Name und Herkunft der Bilder gehen unverändert weiter
  const at: unknown[][] = []
  const placed = sealedIO({ ...io, pdfAt: async (folder, name, d, from) => { at.push([folder, name, from]); out.push(d); return name } }, d => encryptPdf(d, 'geheim'))
  assert.equal(await placed.pdfAt!('tresor:/Ordner', 'x.pdf', plain, ['tresor:/a/1.jpg', 'b/2.png']), 'x.pdf')
  assert.equal(await placed.pdfAt!('Ordner', 'y.pdf', plain), 'y.pdf')
  assert.deepEqual(at, [['tresor:/Ordner', 'x.pdf', ['tresor:/a/1.jpg', 'b/2.png']], ['Ordner', 'y.pdf', undefined]])
  assert.equal(io.pdfAt, undefined)
  // [/feature:pdfconvert]
  for (const d of out) {
    assert.ok(isEncrypted(d))
    await assert.rejects(decryptPdf(d, ''), code('wrong'))
    assert.deepEqual(await facts((await decryptPdf(d, 'geheim')).data), FACTS)
  }
})
// [/feature:pdfprotect]
