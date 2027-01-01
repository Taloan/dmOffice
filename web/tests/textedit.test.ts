// Texteditor (Schalter textedit): Kodierung und Zeilenenden erkennen, Bytes ohne Verlust zurückschreiben, Binärdateien, Einrückung,
// Sprachen und Endungen, Einstellungen, Schalterdateien.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState, type Transaction } from '@codemirror/state'
import { countEol, decode, encode, type Encoding, ENCODINGS, type Eol, EOL, encodingName, eolOf, fileText, guessIndent, isUtf8, lookUtf8, open, openAs, sameBytes, sniff, textPos, toBytes, toLf, twiceEncoded } from '../src/textedit/bytes.ts'
import { crCount, eolChange, eolCounts, eolField, eolRules, hasLongLine, lineRules, reformat, unifyChanges } from '../src/textedit/eol.ts'
import { fixedEol, GROUPS, isCode, isTextFile, langById, langOf, LANGS, TEXT_EXTS, TEXT_NAMES } from '../src/textedit/kinds.ts'
import { darkFor, DEFAULTS, readSettings, zoomStep } from '../src/textedit/settings.ts'

const root = new URL('../../', import.meta.url)
const file = (p: string) => readFileSync(new URL(p, root), 'utf8')
const bytes = (...b: number[]) => Uint8Array.from(b)
const cat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap(p => [...p]))
const U8 = (s: string) => new TextEncoder().encode(s)
const u16 = (s: string, big: boolean) => { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[2 * i + (big ? 1 : 0)] = c & 255; o[2 * i + (big ? 0 : 1)] = c >> 8 } return o }
const latin = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
/** Bytes eines Textes in der Kodierung, unabhängig vom geprüften Code erzeugt */
const raw = (s: string, e: Encoding): Uint8Array => {
  switch (e.charset) {
    case 'utf-8': return e.bom ? cat([0xEF, 0xBB, 0xBF], U8(s)) : U8(s)
    case 'utf-16le': return e.bom ? cat([0xFF, 0xFE], u16(s, false)) : u16(s, false)
    case 'utf-16be': return e.bom ? cat([0xFE, 0xFF], u16(s, true)) : u16(s, true)
    case 'iso-8859-1': return latin(s)
    case 'windows-1252': return latin(s.replace(/€/g, '\x80').replace(/„/g, '\x84').replace(/“/g, '\x93').replace(/”/g, '\x94'))
  }
}
const sniffed = (d: Uint8Array) => { const s = sniff(d); return s.binary ? 'binary' : s.encoding.charset + (s.encoding.bom ? '+bom' : '') }

test('Kodierung: Kennung am Anfang, UTF-8, sonst Windows-1252', () => {
  assert.equal(sniffed(U8('nur ASCII\n')), 'utf-8')
  assert.equal(sniffed(U8('Grüße €')), 'utf-8')
  assert.equal(sniffed(cat([0xEF, 0xBB, 0xBF], U8('Grüße'))), 'utf-8+bom')
  assert.equal(sniffed(cat([0xFF, 0xFE], u16('Grüße', false))), 'utf-16le+bom')
  assert.equal(sniffed(cat([0xFE, 0xFF], u16('Grüße', true))), 'utf-16be+bom')
  assert.equal(sniffed(latin('Gr\xFC\xDFe')), 'windows-1252')
  assert.equal(sniffed(new Uint8Array(0)), 'utf-8')
  // Kennung von UTF-8, der Rest aber nicht ganz: beschädigtes UTF-8, kein Windows-1252
  assert.equal(sniffed(bytes(0xEF, 0xBB, 0xBF, 0xFC, 0x41)), 'utf-8+bom')
})

/** Zufallszahlen, die jeder Lauf gleich zieht */
const dice = (seed: number) => { const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }; return { rnd, pick: <X,>(a: readonly X[]) => a[Math.floor(rnd() * a.length)] } }
// Darunter viele Folgen, die auch in Windows-1252 zufällig gültiges UTF-8 sind: ß“ Ø½ Å² É» ÇÕ NÃ” é+Leerzeichen ohne Umbruch+»
const WORDS = {
  de: 'der und Größe für schön Straße Maß Spaß groß „Wort“ „Spaß“ „Maß“ ‚so‘ – … § 5 € 20 °C m² Ärger »Gruß« Café',
  fr: 'le été élève À «\u00a0liberté\u00a0» «été» déjà où ça œuvre l’année “café” CAFÉ\u00a0: “É” «À» – n° garçon hôtel NOËL',
  es: 'el ¿qué? ¡sí! niño NIÑO «año» “señor” nº 1ª 2º más está corazón',
  pt: 'não NÃO “NÃO” MAÇÃ “MAÇÔ «IRMû ação AÇÃO “É” você maçã',
  nord: 'på Å Ø ø42 Ø½ Ø¾ Å² år være “så” «Nå» smørrebrød Malmö',
  tech: 'Ø½" ±0,5 °C µm m² x² 3×4 ®™ © Länge Schraube Größe Ä² ÷2 ¼ ½',
}
const PLAIN = ['abc', 'test', 'eins', 'x = 1', 'data']
const has = (d: Uint8Array) => d.some(b => b > 127)

test('Echtes Windows-1252 bleibt bearbeitbar, auch mit Folgen, die zufällig gültiges UTF-8 sind', () => {
  const { rnd, pick } = dice(3)
  let seen = 0, lucky = 0
  for (const words of Object.values(WORDS)) for (let i = 0, list = words.split(' '); i < 3000; i++) {
    const text = Array.from({ length: 1 + Math.floor(rnd() ** 2 * 60) }, () => rnd() < 0.5 ? pick(list) : pick(PLAIN)).join(pick([' ', '\r\n', ';']))
    const enc = encode(text, { charset: 'windows-1252', bom: false }); assert.ok(enc.ok, text)
    // Ganz gültiges UTF-8 (nur „Ø½“) lässt sich an den Bytes nicht unterscheiden
    if (!has(enc.data) || isUtf8(enc.data)) continue
    seen++; if (lookUtf8(enc.data).good) lucky++
    const o = open(enc.data)!
    assert.deepEqual([o.encoding.charset, o.lossless], ['windows-1252', true], text)
  }
  assert.ok(seen > 12000 && lucky > 800, seen + ' ' + lucky)
})

test('UTF-8 mit einzelnen beschädigten Stellen wird nur zum Lesen geöffnet, nicht als Windows-1252', () => {
  const { rnd, pick } = dice(5)
  const more = { ...WORDS, ru: 'Привет мир это простой текст «да» — нет', el: 'Καλημέρα κόσμε αυτό είναι κείμενο', pl: 'zażółć gęślą jaźń „tak” się łódź', tr: 'değil için şöyle güzel ığdır çok', ja: '日本語 テキスト ファイル' }
  let seen = 0
  for (const words of Object.values(more)) for (let i = 0, list = words.split(' ').filter(w => /[^\x00-\x7f]/.test(w)); i < 400; i++) {
    let d = U8(Array.from({ length: 20 + Math.floor(rnd() * 60) }, () => rnd() < 0.8 ? pick(list) : pick(PLAIN)).join(' '))
    for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) {
      const high = [...d.keys()].filter(j => d[j] > 127), at = pick(high), how = pick(['weg', 'anders', 'dazu'])
      d = how === 'weg' ? cat(d.slice(0, at), d.slice(at + 1)) : how === 'dazu' ? cat(d.slice(0, at), [pick([0xFC, 0xE4, 0xFF])], d.slice(at)) : cat(d.slice(0, at), [pick([0xFC, 0x93, 0xFF])], d.slice(at + 1))
    }
    if (isUtf8(d)) continue
    seen++
    const s = sniff(d), o = open(d)!
    assert.ok(!s.binary && s.damaged && s.damaged.at >= 0, new TextDecoder().decode(d))
    assert.deepEqual([o.encoding.charset, o.lossless, o.text.includes('\uFFFD')], ['utf-8', false, true])
  }
  assert.ok(seen > 3500, String(seen))
  // Auch die kleine Notiz mit einem heilen und einem kaputten Umlaut; und eine abgeschnittene Datei
  assert.equal(sniffed(cat(U8('Größe und Gr'), [0xF6], U8('sse'))), 'utf-8')
  assert.equal(sniffed(U8('Grüße an Jörg').slice(0, 13)), 'utf-8')
  assert.deepEqual(lookUtf8(cat(U8('ä €'), [0xFF], U8('ü'))), { good: 3, sure: 3, bad: 1, at: 6 })
  // Als Windows-1252 neu gelesen bleibt jedes Byte erhalten; in UTF-8 gespeichert wäre es doppelt kodiert
  const d = cat(U8('Grüße'), [0xFF]), w: Encoding = { charset: 'windows-1252', bom: false }
  assert.equal(openAs(d, w).lossless, true); assert.equal(twiceEncoded(d, sniff(d), w), true)
  assert.equal(twiceEncoded(d, sniff(d), { charset: 'utf-8', bom: false }), false); assert.equal(twiceEncoded(latin('Gr\xFC'), sniff(latin('Gr\xFC')), w), false)
})

test('Kodierung: UTF-16 ohne Kennung wird am Muster der Nullbytes erkannt', () => {
  assert.equal(sniffed(u16('Hallo Welt, das ist ein Text\r\n', false)), 'utf-16le')
  assert.equal(sniffed(u16('Hallo Welt, das ist ein Text\r\n', true)), 'utf-16be')
  const o = open(u16('Zeile 1\r\nZeile 2\r\n', false))!
  assert.deepEqual([o.encoding, o.text, o.eol, o.lossless], [{ charset: 'utf-16le', bom: false }, 'Zeile 1\nZeile 2\n', 'crlf', true])
})

test('Binärdateien werden nicht als Text geöffnet', () => {
  assert.equal(sniffed(bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52)), 'binary')
  assert.equal(sniffed(cat(U8('Text mit einem Nullbyte'), [0], U8('mittendrin'))), 'binary')
  assert.equal(sniffed(bytes(0xFF, 0xFE, 0, 0, 0x41, 0, 0, 0)), 'binary') // UTF-32
  assert.equal(sniffed(bytes(0x50, 0x4B, 3, 4, 20, 0, 0, 0, 8, 0)), 'binary') // Zip
  assert.equal(sniffed(Uint8Array.from({ length: 400 }, (_, i) => 1 + i % 8)), 'binary') // fast nur Steuerzeichen
  assert.equal(open(bytes(0x4D, 0x5A, 0x90, 0, 3, 0, 0, 0)), null)
  // Einzelne Steuerzeichen machen einen Text nicht zur Binärdatei
  assert.equal(sniffed(U8('Seite 1\f\nSeite 2 \x1b[0m\n')), 'utf-8')
})

const SAMPLE = 'Grüße aus Köln\n\tzweite Zeile “mit” €\n\nletzte'
const LINES: Record<string, (s: string) => string> = {
  crlf: s => s.replace(/\n/g, '\r\n'), lf: s => s, cr: s => s.replace(/\n/g, '\r'),
  gemischt: s => { let i = 0; return s.replace(/\n/g, () => ['\r\n', '\n', '\r'][i++ % 3]) },
  ohne: s => s.replace(/\n/g, ' '),
}

for (const e of [...ENCODINGS, { charset: 'utf-16le', bom: false } as Encoding, { charset: 'utf-16be', bom: false } as Encoding])
  for (const [kind, lines] of Object.entries(LINES))
    for (const tail of ['', 'ende'])
      test(`Ohne Änderung entstehen dieselben Bytes: ${encodingName(e)}, Zeilenenden ${kind}${tail ? ', Zeilenende am Schluss' : ''}`, () => {
        const sample = e.charset === 'iso-8859-1' ? SAMPLE.replace(/[“”€]/g, '"') : SAMPLE
        const text = lines(sample + (tail ? '\n' : ''))
        const data = raw(text, e)
        // Erkennen und öffnen, wie es der Editor tut; die 8-Bit-Kodierungen lassen sich nicht unterscheiden und werden gewählt
        const o = e.charset === 'iso-8859-1' ? openAs(data, e) : open(data)!
        assert.ok(o, 'als Text erkannt')
        assert.deepEqual(o.encoding, e)
        assert.equal(o.lossless, true)
        assert.equal(o.mixed, kind === 'gemischt')
        if (kind !== 'gemischt' && kind !== 'ohne') assert.equal(o.eol, kind)
        // Im Editor trennt nur \n; bei gemischten Zeilenenden bleiben die \r als Zeichen stehen
        assert.equal(o.text, kind === 'gemischt' ? text : toLf(text))
        if (kind !== 'gemischt') assert.ok(!o.text.includes('\r'))
        const back = toBytes(o.text, o.encoding, o.eol)
        assert.ok(back.ok)
        assert.deepEqual([...back.data], [...data])
        // Durch den Zustand des Editors hindurch: Text hinein, Text heraus
        const state = EditorState.create({ doc: o.text, extensions: lineRules })
        assert.equal(state.doc.toString(), o.text)
        assert.equal(state.field(crCount) > 0, kind === 'gemischt')
        const again = toBytes(state.doc.toString(), o.encoding, o.eol)
        assert.ok(again.ok && sameBytes(again.data, data))
      })

test('Zeilenenden: zählen und erkennen', () => {
  assert.deepEqual(countEol('a\r\nb\nc\rd\r\n'), { crlf: 2, lf: 1, cr: 1 })
  assert.deepEqual(countEol('a\r\rb'), { crlf: 0, lf: 0, cr: 2 })
  assert.equal(eolOf(countEol('a\r\nb\r\n')), 'crlf')
  assert.equal(eolOf(countEol('a\nb')), 'lf')
  assert.equal(eolOf(countEol('a\rb')), 'cr')
  assert.equal(eolOf(countEol('a\r\nb\n')), 'mixed')
  assert.equal(eolOf(countEol('ohne')), null)
  // Datei ohne Zeilenende: Es gilt das mitgegebene, für die erste neue Zeile
  assert.equal(open(U8('ohne'), 'crlf')!.eol, 'crlf')
  assert.equal(fileText('a\nb', 'crlf'), 'a\r\nb')
  assert.equal(fileText('a\nb', 'cr'), 'a\rb')
  // Stehen \r im Text (gemischt), wird nichts eingesetzt
  assert.equal(fileText('a\r\nb\nc', 'crlf'), 'a\r\nb\nc')
})

test('Zeilenende umstellen ändert nur die Zeilenenden', () => {
  const o = open(U8('eins\r\nzwei\r\n'))!
  const lf = toBytes(o.text, o.encoding, 'lf'), cr = toBytes(o.text, o.encoding, 'cr')
  assert.ok(lf.ok && cr.ok)
  assert.equal(new TextDecoder().decode(lf.data), 'eins\nzwei\n')
  assert.equal(new TextDecoder().decode(cr.data), 'eins\rzwei\r')
})

test('Kodierung umstellen: dieselben Zeichen in anderen Bytes', () => {
  const o = open(latin('Gr\xFC\xDFe \x80\r\n'))!
  assert.equal(o.text, 'Grüße €\n')
  for (const e of ENCODINGS.filter(x => x.charset !== 'iso-8859-1')) {
    const b = toBytes(o.text, e, o.eol)
    assert.ok(b.ok, encodingName(e))
    assert.equal(decode(b.data, e), 'Grüße €\r\n', encodingName(e))
    assert.deepEqual(open(b.data)!.encoding, e)
  }
})

test('Was die Kodierung nicht aufnimmt, wird nicht ersetzt, sondern gemeldet', () => {
  assert.deepEqual(encode('ab→c', { charset: 'windows-1252', bom: false }), { ok: false, bad: { at: 2, char: '→' } })
  assert.deepEqual(encode('a€', { charset: 'iso-8859-1', bom: false }), { ok: false, bad: { at: 1, char: '€' } })
  assert.deepEqual(encode('x😀', { charset: 'windows-1252', bom: false }), { ok: false, bad: { at: 1, char: '😀' } })
  // Halbes Ersatzzeichen: in UTF-8 nicht darstellbar, in UTF-16 schon
  const half = encode('a\ud83d', { charset: 'utf-8', bom: false })
  assert.ok(!half.ok && half.bad.at === 1)
  assert.ok(encode('a\ud83d', { charset: 'utf-16le', bom: true }).ok)
  // Die Stelle zählt im Text der Datei, also mit ihren Zeilenenden
  const b = toBytes('a\n→', { charset: 'windows-1252', bom: false }, 'crlf')
  assert.ok(!b.ok && b.bad.at === 3)
})

test('Windows-1252 und Latin-1: jedes Byte geht hin und zurück', () => {
  const all = Uint8Array.from({ length: 255 }, (_, i) => i + 1).filter(b => b !== 10 && b !== 13)
  for (const charset of ['windows-1252', 'iso-8859-1'] as const) {
    const e = { charset, bom: false }, text = decode(all, e), back = encode(text, e)
    assert.ok(back.ok)
    assert.deepEqual([...back.data], [...all])
  }
  assert.equal(decode(bytes(0x80, 0x84, 0x93, 0xFC), { charset: 'windows-1252', bom: false }), '€„“ü')
  assert.equal(decode(bytes(0x80, 0xFC), { charset: 'iso-8859-1', bom: false }), '\x80ü')
})

test('Was sich nicht ohne Verlust zurückschreiben ließe, wird nur zum Lesen geöffnet', () => {
  // UTF-16 mit ungerader Länge
  const odd = cat([0xFF, 0xFE], u16('ab', false), [0x41])
  const o = open(odd)!
  assert.deepEqual([o.lossless, o.why], [false, 'odd'])
  // Als UTF-8 gelesen, obwohl die Bytes es nicht sind
  const forced = openAs(latin('Gr\xFC\xDFe'), { charset: 'utf-8', bom: false })
  assert.deepEqual([forced.lossless, forced.why], [false, 'invalid'])
  assert.ok(forced.text.includes('\uFFFD'))
  // Überlange Form und Ersatzzeichenhälfte sind kein UTF-8
  assert.equal(isUtf8(bytes(0xC0, 0x80)), false)
  assert.equal(isUtf8(bytes(0xED, 0xA0, 0x80)), false)
  // UTF-16 mit halbem Ersatzzeichen bleibt, wie es ist
  const lone = cat([0xFF, 0xFE], [0x41, 0, 0x3D, 0xD8, 0x42, 0])
  assert.equal(open(lone)!.lossless, true)
  // Eine Kennung mitten im Text ist ein Zeichen
  const inner = U8('a\uFEFFb')
  assert.equal(open(inner)!.text, 'a\uFEFFb')
  assert.equal(open(inner)!.lossless, true)
})

test('Gemischte Zeilenenden: Bearbeiten und Rückgängig lassen die übrigen Zeilen, wie sie sind', () => {
  const text = 'eins\r\nzwei\ndrei\rvier\r\n'
  let state = EditorState.create({ doc: text, extensions: [lineRules, history()] })
  assert.equal(state.doc.lines, 4) // nur \n trennt: „drei\rvier\r“ ist eine Zeile
  assert.deepEqual(eolCounts(state.doc), { crlf: 2, lf: 1, cr: 1 })
  assert.equal(state.field(crCount), 3)
  // Eine Zeile ändern
  state = state.update({ changes: { from: 6, to: 10, insert: 'ZWEI' } }).state
  assert.equal(state.doc.toString(), 'eins\r\nZWEI\ndrei\rvier\r\n')
  // Vereinheitlichen in einem Schritt
  state = state.update({ changes: unifyChanges(state.doc) }).state
  assert.equal(state.doc.toString(), 'eins\nZWEI\ndrei\nvier\n')
  assert.equal(state.field(crCount), 0)
  assert.equal(state.doc.lines, 5)
  // Zweimal zurück: wieder genau der Text der Datei
  const back = (s: EditorState) => { let tr: Transaction | null = null; undo({ state: s, dispatch: x => { tr = x } }); return (tr as Transaction | null)?.state ?? s }
  state = back(back(state))
  assert.equal(state.doc.toString(), text)
  assert.equal(state.field(crCount), 3)
  assert.deepEqual(unifyChanges(EditorState.create({ doc: 'a\nb', extensions: lineRules }).doc), [])
})

test('Gemischte Zeilenenden: Verschwindet das letzte \\r aus dem Text, bleiben die übrigen Zeilenenden, wie sie in der Datei stehen', () => {
  // Viele LF, ein CRLF: Auf einem Gerät mit CRLF als Vorgabe dürfen daraus nicht lauter CRLF werden
  for (const fallback of ['crlf', 'lf', 'cr'] as const) {
    const data = U8('a\nb\nc\r\nd\ne\n'), o = open(data, fallback)!
    assert.deepEqual([o.mixed, o.eol, o.lossless], [true, 'lf', true])
    let state = EditorState.create({ doc: o.text, extensions: [lineRules, eolRules(o.eol), history()] })
    const at = o.text.indexOf('\r')
    state = state.update({ changes: { from: at, to: at + 1 } }).state
    assert.equal(state.field(crCount), 0)
    const out = toBytes(state.doc.toString(), o.encoding, state.field(eolField))
    assert.ok(out.ok && sameBytes(out.data, U8('a\nb\nc\nd\ne\n')), fallback)
  }
  // Nur CR und CRLF gemischt: Fällt jedes \r weg, bleibt von jedem CRLF das LF
  const o = open(U8('a\rb\r\nc\r\n'), 'crlf')!
  assert.deepEqual([o.mixed, o.eol, o.text], [true, 'lf', 'a\rb\r\nc\r\n'])
  // Ohne Zeilenende gilt die Vorgabe, bei einer Art die der Datei
  assert.deepEqual([open(U8('ohne'), 'cr')!.eol, open(U8('a\r\nb'), 'lf')!.eol, open(U8('a\rb'), 'lf')!.eol], ['cr', 'crlf', 'cr'])
})

test('Zeilenende umstellen gehört zum Verlauf: Rückgängig und Wiederholen stellen Text und Zeilenende zusammen her', () => {
  const step = (s: EditorState, f: typeof undo) => { let tr: Transaction | null = null; f({ state: s, dispatch: x => { tr = x } }); return (tr as Transaction | null)?.state ?? s }
  const saved = (s: EditorState) => { const b = toBytes(s.doc.toString(), { charset: 'utf-8', bom: false }, s.field(eolField)); return b.ok ? new TextDecoder().decode(b.data) : null }
  // Eine Art Zeilenende: nur das Zeilenende wechselt, der Text bleibt
  const one = EditorState.create({ doc: 'a\nb\n', extensions: [lineRules, eolRules('crlf'), history()] })
  assert.equal(saved(one), 'a\r\nb\r\n')
  const lf = one.update(eolChange(one, 'lf')).state
  assert.deepEqual([lf.field(eolField), saved(lf)], ['lf', 'a\nb\n'])
  assert.deepEqual([step(lf, undo).field(eolField), saved(step(lf, undo))], ['crlf', 'a\r\nb\r\n'])
  assert.equal(saved(step(step(lf, undo), redo)), 'a\nb\n')
  // Gemischt zu CRLF vereinheitlichen, zurück und wieder vor
  const file = 'a\nb\r\nc\rd\n'
  const mixed = EditorState.create({ doc: file, extensions: [lineRules, eolRules('lf'), history()] })
  assert.equal(saved(mixed), file)
  const crlf = mixed.update(eolChange(mixed, 'crlf')).state
  assert.deepEqual([crlf.field(crCount), saved(crlf)], [0, 'a\r\nb\r\nc\r\nd\r\n'])
  const back = step(crlf, undo)
  assert.deepEqual([back.doc.toString(), back.field(eolField), saved(back)], [file, 'lf', file])
  // Nach dem Zurücknehmen von Hand jedes \r löschen: Es bleiben einzelne LF, nicht das vorhin gewählte CRLF
  let hand = back
  for (let i = hand.doc.toString().indexOf('\r'); i >= 0; i = hand.doc.toString().indexOf('\r')) hand = hand.update({ changes: { from: i, to: i + 1 } }).state
  assert.equal(saved(hand), 'a\nb\ncd\n')
  assert.equal(saved(step(back, redo)), 'a\r\nb\r\nc\r\nd\r\n')
})

test('Neu lesen in einer Kodierung mit Kennung: Ob die Kennung da ist, sagt die Datei', () => {
  const le = cat(u16('ab\r\n', false)), o = openAs(le, { charset: 'utf-16le', bom: true })
  assert.deepEqual([o.encoding, o.text, o.lossless], [{ charset: 'utf-16le', bom: false }, 'ab\n', true])
  const with8 = cat([0xEF, 0xBB, 0xBF], U8('ä\n')), p = openAs(with8, { charset: 'utf-8', bom: false })
  assert.deepEqual([p.encoding, p.text, p.lossless], [{ charset: 'utf-8', bom: true }, 'ä\n', true])
  const q = openAs(U8('ä\n'), { charset: 'utf-8', bom: true })
  assert.deepEqual([q.encoding, q.lossless], [{ charset: 'utf-8', bom: false }, true])
})

test('Sehr lange Zeilen werden erkannt', () => {
  assert.equal(hasLongLine(EditorState.create({ doc: 'kurz\n' + 'x'.repeat(30_000) }).doc), true)
  assert.equal(hasLongLine(EditorState.create({ doc: ('x'.repeat(200) + '\n').repeat(500) }).doc), false)
})

test('Einrückung aus der Datei', () => {
  assert.deepEqual(guessIndent('a\n\tb\n\t\tc\n'), { tabs: true, width: 4 })
  assert.deepEqual(guessIndent('{\n  "a": {\n    "b": 1\n  }\n}\n'), { tabs: false, width: 2 })
  assert.deepEqual(guessIndent('def f():\n    if x:\n        return 1\n    return 2\n'), { tabs: false, width: 4 })
  assert.deepEqual(guessIndent('a:\n   b:\n      c: 1\n'), { tabs: false, width: 3 })
  assert.equal(guessIndent('ohne\nEinrückung\n'), null)
  assert.equal(guessIndent(''), null)
  // Sternchen von Blockkommentaren zählen nicht als Einrückung
  assert.equal(guessIndent('/**\n * a\n * b\n */\nx\n'), null)
})

test('Sprache aus Endung und Name', () => {
  assert.equal(langOf('a/b/Plan.JSON')!.id, 'json')
  assert.equal(langOf('x.tsx')!.id, 'tsx')
  assert.equal(langOf('Dockerfile')!.id, 'dockerfile')
  assert.equal(langOf('.gitignore')!.id, 'ignore')
  assert.deepEqual(['Makefile', 'CMakeLists.txt', 'tsconfig.json', 'nginx.conf', 'andere.conf', 'hosts', 'x.bat', 'a.jsonl', 'Jenkinsfile'].map(n => langOf(n)!.id), ['makefile', 'cmake', 'jsonc', 'nginx', 'ini', 'text', 'batch', 'jsonl', 'groovy'])
  assert.equal(langOf('C:\\Ordner\\notiz.txt')!.id, 'text')
  assert.equal(langOf('bild.png'), null)
  assert.equal(langOf('ohne-endung'), null)
  assert.equal(isTextFile('a.ps1'), true)
  assert.equal(isTextFile('a.dmdoc'), false)
  assert.equal(isCode('a.cs'), true)
  assert.equal(isCode('a.txt'), false)
  assert.equal(langById('gibtesnicht').id, 'text')
  // Neue Dateien: Shell-Skripte mit LF, Stapeldateien mit CRLF, sonst wie das Gerät
  assert.deepEqual(['a/start.sh', 'Dockerfile', '.bashrc', 'lauf.BAT', 'x.reg', 'notiz.txt', 'a.py'].map(fixedEol), ['lf', 'lf', 'lf', 'crlf', 'crlf', null, null])
  // Jede Endung und jeder Name steht genau einmal in der Tabelle
  const exts = LANGS.flatMap(l => l.exts), names = LANGS.flatMap(l => l.names)
  assert.equal(new Set(exts).size, exts.length)
  assert.equal(new Set(names).size, names.length)
  for (const e of exts) assert.match(e, /^\.[a-z0-9]+$/)
  for (const n of names) assert.match(n, /^[a-z0-9._-]+$/)
  const ids = LANGS.map(l => l.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const l of LANGS) { assert.ok(GROUPS.some(g => g[0] === l.group), l.id); assert.ok(l.exts.length + l.names.length > 0, l.id) }
  // Die eigenen Formate und die der Office-Editoren gehören nicht dazu
  for (const e of ['.dmdoc', '.dmtable', '.docx', '.xlsx', '.pptx', '.pdf', '.odt', '.ods']) assert.ok(!TEXT_EXTS.includes(e), e)
})


test('Endungen und Dateinamen stimmen mit dem Server überein', () => {
  const cs = file('DmOffice.Server/Dav/TextSave.cs')
  const names = (name: string) => [...new RegExp(`${name} =\\s*\\[([^\\]]*)\\]`).exec(cs)![1].matchAll(/"([^"]+)"/g)].map(m => m[1])
  assert.deepEqual(names('Extensions'), TEXT_EXTS)
  assert.deepEqual(names('Names'), TEXT_NAMES)
})

test('Zeichen, das nicht passt: Die Stelle im Text stimmt bei jedem Zeilenende', () => {
  const text = 'eins\nzwei\n\ndr→ei\n', at = text.indexOf('→')
  for (const eol of ['lf', 'crlf', 'cr'] as const) {
    const b = toBytes(text, { charset: 'windows-1252', bom: false }, eol)
    assert.ok(!b.ok); assert.equal(textPos(text, eol, b.bad.at), at, eol)
  }
  assert.equal(textPos('a\r\nb\n→', 'lf', 5), 5) // gemischt: der Text ist schon der der Datei
})

test('Einrücken bei gemischten Zeilenenden: Es gilt das häufigste der Datei, nicht still LF; ein Schritt zurück', () => {
  const make = (doc: string, eol: Eol) => EditorState.create({ doc, extensions: [lineRules, eolRules(eol), history()] })
  const s = make('{"a":1,\r\n"b":2,\r\n"c":3}\n', 'lf'), r = reformat(s, '{\n  "a": 1\n}\n')!
  const next = s.update(r.spec).state
  assert.deepEqual([r.eol, next.field(eolField), next.field(crCount), next.doc.toString()], ['crlf', 'crlf', 0, '{\n  "a": 1\n}\n'])
  assert.equal(fileText(next.doc.toString(), next.field(eolField)), '{\r\n  "a": 1\r\n}\r\n')
  let old: EditorState | null = null; undo({ state: next, dispatch: tr => { old = tr.state } })
  assert.deepEqual([old!.doc.toString(), old!.field(eolField)], [s.doc.toString(), 'lf'])
  // Auch ein \r in einem Kommentar oder Text des Dokuments
  assert.equal(s.update(reformat(s, '/* x\r\ny */\n1')!.spec).state.field(crCount), 0)
  // Einheitlich: Das Zeilenende der Datei bleibt, wie es ist
  const u = make('{"a":1}', 'crlf'), v = reformat(u, '{\n"a":1}')!
  assert.deepEqual([v.eol, u.update(v.spec).state.field(eolField)], [null, 'crlf']); assert.equal(reformat(u, '{"a":1}'), null)
})

test('Einstellungen: Unbekanntes fällt auf die Vorgabe zurück', () => {
  assert.deepEqual(readSettings(undefined), DEFAULTS)
  assert.deepEqual(readSettings('x'), DEFAULTS)
  assert.deepEqual(readSettings({ wrap: true, width: 2, zoom: 150, lineNumbers: 'ja' }), { ...DEFAULTS, wrap: true, width: 2, zoom: 150 })
  assert.equal(readSettings({ width: 99 }).width, 16)
  assert.equal(readSettings({ zoom: 1 }).zoom, 50)
  assert.equal(readSettings({ zoom: NaN }).zoom, 100)
  // Darstellung: 0 wie dmOffice, 1 hell, 2 dunkel; anderes fällt auf den Rand oder die Vorgabe
  assert.equal(readSettings({ look: 2 }).look, 2)
  assert.equal(readSettings({ look: 7 }).look, 2)
  assert.equal(readSettings({ look: 'dunkel' }).look, 0)
  assert.deepEqual([darkFor(0, false), darkFor(0, true), darkFor(1, true), darkFor(2, false)], [false, true, false, true])
  assert.equal(zoomStep(100, 1), 110)
  assert.equal(zoomStep(105, -1), 100)
  assert.equal(zoomStep(300, 1), 300)
  assert.equal(zoomStep(50, -1), 50)
})

test('Schalter textedit: Zielversion 2.5, alle Dateien stehen in features.parts.json', { skip: !existsSync(new URL('../../features.parts.json', import.meta.url)) }, () => {
  assert.equal(JSON.parse(file('DmOffice.Server/features.json')).textedit, '2.5')
  const part = JSON.parse(file('features.parts.json')).textedit as { files: string[] }
  for (const f of ['web/src/textedit', 'web/tests/textedit.test.ts', 'web/tests/texteditLangs.test.ts', 'web/tests/texteditCheck.test.ts', 'web/tests/texteditFormat.test.ts', 'web/tests/texteditEngine.test.ts', 'web/src/i18n/en/textedit.ts', 'DmOffice.Server/Dav/TextSave.cs', 'docs/texteditor-konzept.md', 'docs/texteditor-endungen.json', 'tools/texteditor-endungen.mjs']) assert.ok(part.files.includes(f), f)
  // Der Editor wird nachgeladen: Außerhalb seines Ordners führt kein fester Import zu CodeMirror
  const users = ['web/src/files/FilesView.tsx', 'web/src/files/common.tsx']
  for (const f of users) {
    const src = file(f)
    assert.ok(!/from '@codemirror|from '@lezer/.test(src), f)
    for (const m of src.matchAll(/^import .* from '\.\.\/textedit\/([^']+)'/gm)) assert.match(m[1], /^kinds(\.ts)?$/, f + ': ' + m[0])
  }
  assert.ok(!/@codemirror|@lezer|fluentui|react/.test(file('web/src/textedit/kinds.ts').replace(/\/\/.*$/gm, '')))
})

test('Dateiliste: Geöffnete Textdateien gelten als verwendet; „Im Browser bearbeiten“ bleibt beim Office-Server', () => {
  const src = file('web/src/files/FilesView.tsx'), live = src.split('\n').filter(l => !/^\s*\{\/\* \{single/.test(l)) // ohne die Fassung für den Zuschnitt
  // Alle Wege in den Texteditor führen über openText, und das meldet die Datei
  assert.match(src, /const openText = .*\/api\/files\/used.*setEditing\(/)
  const ways = live.filter(l => /canText\((i|cur|single)\)/.test(l) && /open|bearbeiten/.test(l) && !/previewText/.test(l) && !/const canText/.test(l))
  assert.equal(ways.length, 4)
  for (const l of ways) { assert.match(l, /openText\(/); assert.doesNotMatch(l, /setEditing\(/) }
  const office = live.filter(l => l.includes("t('Im Browser bearbeiten')"))
  assert.equal(office.length, 2); for (const l of office) assert.match(l, /office: true/)
  assert.match(src, /const ownText = .*!editing\.office/)
  // Daneben steht „Als Text bearbeiten“, auch wenn der Office-Server die Datei kann (CSV)
  const text = live.filter(l => l.includes("t('Als Text bearbeiten')")); assert.equal(text.length, 2)
  for (const l of text) assert.match(l, /officeMode\(single, office\) === 'edit'/)
})
