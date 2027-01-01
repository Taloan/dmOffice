// [feature:pdfconvert]
// PDF-Editor: Vergleich zweier PDFs (Wortvergleich, Umbruch, Kopfzeilen, verschobene Seiten, Bilder)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { degrees, PDFDocument, PDFString, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { chooseMode, CMP_IMAGE, type CmpDiff, cmpEntries, cmpFields, cmpItems, cmpLow, type CmpPage, cmpScope, cmpShown, comparePdf, imageDiff, lookOf, type Pixels } from '../src/pdf/compare.ts'
import { diffTokens, interner, type Op, softenOps } from '../src/pdf/textDiff.ts'
import { cpuMs } from './cputime.ts'

const rng = (seed: number) => () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32
const SYL = ['ka', 'lo', 'mi', 'ter', 'ban', 'sun', 'gel', 'ro', 'fa', 'dem', 'wi', 'pro', 'nach', 'be', 'stu']
const words = (n: number, seed = 1) => { const r = rng(seed); return Array.from({ length: n }, (_, i) => { let w = ''; for (let k = 2 + Math.floor(r() * 4); k--;) w += SYL[Math.floor(r() * SYL.length)]; return i % 12 === 11 ? w + '.' : w }) }

interface Look { width?: number; perPage?: number; hyphen?: boolean; head?: (page: number, all: number) => string; rot?: number; crop?: number }
/** Wörter mit pdf-lib in Zeilen setzen, wahlweise mit Silbentrennung, Kopf- und Fußzeile */
async function pdf(list: string[], o: Look = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), width = o.width ?? 400, perPage = o.perPage ?? 40, lines: string[] = []
  let line = ''
  const w = (s: string) => font.widthOfTextAtSize(s, 10)
  for (const word of list) {
    if (word === '\f') { lines.push(line, '\f'); line = ''; continue }
    if (w(`${line} ${word}`) <= width) { line = line ? `${line} ${word}` : word; continue }
    if (o.hyphen && word.length > 6) { lines.push(`${line} ${word.slice(0, 3)}-`); line = word.slice(3) } else { lines.push(line); line = word }
  }
  lines.push(line)
  const pages: string[][] = [[]]
  for (const l of lines) { if (l === '\f' || pages[pages.length - 1].length === perPage) pages.push([]); if (l !== '\f') pages[pages.length - 1].push(l) }
  pages.forEach((ls, n) => {
    const page = doc.addPage([500, 800]), dx = o.crop ?? 0
    if (o.crop) { page.setMediaBox(0, 0, 500 + 2 * dx, 800 + 2 * dx); page.setCropBox(dx, dx, 500, 800) }
    if (o.rot) page.setRotation(degrees(o.rot))
    const put = (t: string, x: number, y: number) => o.rot === 90 ? page.drawText(t, { x: 500 - y * 0.6, y: x, size: 10, font, rotate: degrees(90) }) : page.drawText(t, { x: x + dx, y: y + dx, size: 10, font })
    if (o.head) put(o.head(n + 1, pages.length), 50, 770)
    ls.forEach((t, i) => t && put(t, 50, 730 - i * 14))
    if (o.head) put(`Seite ${n + 1} von ${pages.length}`, 220, 30)
  })
  return doc.save()
}
async function read(bytes: Uint8Array): Promise<CmpPage[]> {
  const task = getDocument({ data: bytes.slice(), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }), d = await task.promise, out: CmpPage[] = []
  for (let i = 1; i <= d.numPages; i++) out.push({ items: cmpItems((await (await d.getPage(i)).getTextContent()).items) })
  await task.destroy()
  return out
}
const make = async (list: string[], o?: Look) => read(await pdf(list, o))
const page = (...lines: string[]): CmpPage => ({ items: lines.map((str, i) => ({ str, x: 50, y: 700 - 20 * i, w: str.length * 5, h: 10, eol: true })) })
const brief = (r: Awaited<ReturnType<typeof comparePdf>>) => r.changes.map(c => [c.kind, c.left?.text ?? '', c.right?.text ?? ''])

// ---------------------------------------------------------------- Wortvergleich
function check(ops: Op[], a: ArrayLike<number>, b: ArrayLike<number>) {
  let i = 0, j = 0, same = 0
  for (const o of ops) {
    assert.deepEqual([o.a0, o.b0], [i, j])
    if (o.eq) { assert.equal(o.a1 - o.a0, o.b1 - o.b0); for (let k = 0; k < o.a1 - o.a0; k++) assert.equal(a[o.a0 + k], b[o.b0 + k]); same += o.a1 - o.a0 } else assert.ok(o.a1 > o.a0 || o.b1 > o.b0)
    i = o.a1; j = o.b1
  }
  assert.deepEqual([i, j], [a.length, b.length])
  return same
}
test('Wortvergleich: zufällige Folgen ergeben gültige Abschnitte, kleine den kürzesten Weg', () => {
  const r = rng(5)
  for (let n = 0; n < 1500; n++) {
    const len = n < 1300 ? 30 : 600, abc = 2 + Math.floor(r() * (n % 3 ? 4 : 60)), gen = () => Int32Array.from({ length: Math.floor(r() * len) }, () => Math.floor(r() * abc)), a = gen(), b = gen()
    const same = check(diffTokens(a, b).ops, a, b)
    if (len > 30) continue
    const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
    assert.equal(same, t[0][0])
  }
})
test('Wortvergleich: 200.000 Wörter je Seite bleiben im Zeitrahmen, auch im ungünstigsten Fall', () => {
  const r = rng(9), N = 200000, rand = (abc: number) => Int32Array.from({ length: N }, () => Math.floor(r() * abc))
  const base = rand(20000), edited = Int32Array.from([...base].flatMap((x, i) => i % 97 === 5 ? [] : i % 89 === 3 ? [x, 7] : [x]))
  for (const [name, a, b] of [['bearbeitet', base, edited], ['wenige Wörter', rand(3), rand(3)], ['fremd', rand(5000), rand(5000)], ['ohne Gemeinsames', rand(50), rand(50).map(x => x + 50)], ['umgekehrt', base, base.slice().reverse()]] as const) {
    const t = cpuMs(), d = diffTokens(a, b), ms = cpuMs(t)
    check(d.ops, a, b)
    // Vorgabe rund 3 s; Luft für einen ausgelasteten Rechner
    assert.ok(ms < 18000, `${name}: ${ms} ms`)
    if (name === 'bearbeitet') assert.ok(!d.coarse)
  }
})
test('Zahlen je Wort: gleiches Wort, gleiche Zahl über beide Folgen', () => { const f = interner(); assert.deepEqual([...f(['a', 'b', 'a'])], [0, 1, 0]); assert.deepEqual([...f(['b', 'c'])], [1, 2]) })

// ---------------------------------------------------------------- Dokumente
test('Reiner Umbruch: andere Zeilenbreite, Silbentrennung, Seitenzahl und Kopfzeilen ergeben keine Änderung', async () => {
  const list = words(2600), head = () => 'Handbuch Musterwerk GmbH'
  const a = await make(list, { head }), b = await make(list, { head, width: 310, perPage: 33, hyphen: true })
  assert.ok(b.length > a.length)
  const r = await comparePdf(a, b)
  assert.deepEqual(brief(r), []); assert.equal(r.summary.pages.added, 0); assert.ok(r.pairs.some(p => p.state === 'flow')); assert.equal(r.pairs.filter(p => p.right !== undefined).length, b.length)
})
test('Bekannte Änderungen trotz Umbruch: ersetzt, eingefügt, entfernt, mit Lage', async () => {
  const list = words(1500, 3), next = list.slice()
  next[1200] = 'ERSATZWORT'; next.splice(700, 3); next.splice(300, 0, 'ganz', 'neuer', 'Einschub')
  const r = await comparePdf(await make(list), await make(next, { width: 330, hyphen: true }))
  assert.deepEqual(brief(r), [['added', '', 'ganz neuer Einschub'], ['removed', list.slice(700, 703).join(' '), ''], ['changed', list[1200], 'ERSATZWORT']])
  for (const c of r.changes) { for (const s of [c.left, c.right]) if (s) { assert.ok(s.rects.length >= 1 && s.rects.length <= 2); for (const q of s.rects) assert.ok(q.x >= 49 && q.x + q.w <= 460 && q.h > 8 && q.h < 16) } assert.equal(!!c.at, c.kind !== 'changed') }
  assert.deepEqual([r.summary.words.added, r.summary.words.removed], [4, 4])
})
test('Kopfzeile geändert: eine Meldung für alle Seiten; Seitenzahlen zählen nicht', async () => {
  const list = words(2000, 4), a = await make(list, { head: n => `Stand 2024 Blatt ${n}` }), b = await make(['Neu', 'davor.', ...list], { width: 300, head: n => `Stand 2025 Blatt ${n}` })
  const r = await comparePdf(a, b)
  assert.deepEqual(brief(r).sort(), [['added', '', 'Neu davor.'], ['changed', '2024', '2025']])
  const run = r.changes.find(c => c.running)!.running!
  assert.deepEqual([run.left.length, run.right.length], [a.length, b.length]); assert.ok(r.summary.pageNumbers > 0)
})
test('Beträge am Seitenende sind keine Seitenzahlen; eine einzeln geänderte Kopfzeile ist eine Änderung', async () => {
  const doc = (sum: number[], head = 'Rechnung Kopf') => sum.map((s, i) => page(i === 1 ? head : 'Rechnung Kopf', ...words(12, 20 + i), `Summe ${s}`))
  assert.deepEqual(brief(await comparePdf(doc([10, 55, 20]), doc([10, 56, 20]))), [['changed', '55', '56']])
  assert.deepEqual(brief(await comparePdf(doc([10, 55, 20]), doc([10, 55, 20], 'Mahnung Kopf'))).length, 1)
})
test('Steigende Nummern in Randzeilen sind nur mit Seitenangabe Seitenzahlen [ver0]', async () => {
  const doc = (heads: string[]) => heads.map((h, i) => page(h, ...Array.from({ length: 6 }, (_, k) => words(7, 60 + i * 9 + k).join(' '))))
  const cmp = async (a: string[], b: string[]) => comparePdf(doc(a), doc(b)), no = (p: string, n: number[]) => n.map(x => p.replace('#', String(x)))
  assert.deepEqual(brief(await cmp(no('Rechnung Nr. #', [1001, 1002, 1003]), no('Rechnung Nr. #', [2001, 2002, 2003]))), [['changed', '1001', '2001'], ['changed', '1002', '2002'], ['changed', '1003', '2003']])
  assert.deepEqual(brief(await cmp(no('Artikel #', [1, 2, 3, 4, 5]), no('Artikel #', [1, 2, 3, 4, 7]))), [['changed', '5', '7']])
  assert.deepEqual(brief(await cmp(no('Rechnung Nr. #', [101, 102, 103, 104, 105]), no('Rechnung Nr. #', [101, 102, 103, 104, 205]))), [['changed', '105', '205']])
  assert.deepEqual(brief(await cmp(no('Seite #', [1, 2, 3, 4, 5]), no('Seite #', [1, 2, 3, 4, 9]))), [['changed', 'Seite 5', 'Seite 9']], 'Ausreißer in der Zählung')
  // Gleichbleibende Zahl, die zufällig der Seitenanzahl entspricht
  const v = await comparePdf(doc(no('Vertrag Version #', [2, 2])), doc(no('Vertrag Version #', [3, 3, 3])))
  assert.ok(v.changes.some(c => c.kind === 'changed' && c.left!.text === '2' && c.right!.text === '3'))
  // Echte Seitenzahlen bleiben ohne Meldung, werden aber gezählt
  for (const h of ['Seite # von 4', '- # -', '# / 4', 'Page #', 'Handbuch - # -']) {
    const r = await cmp(no(h, [1, 2, 3, 4]), no(h, [5, 6, 7, 8]))
    assert.deepEqual([r.summary.total, r.summary.pageNumbers], [0, 4], h)
  }
  // Seitenzahl am Rand neben dem Titel, nur durch den Abstand erkennbar
  const wide = (title: string, from: number) => [0, 1, 2, 3].map((i): CmpPage => { const p = page(...Array.from({ length: 6 }, (_, k) => words(7, 90 + i * 9 + k).join(' '))); return { items: [{ str: title, x: 50, y: 760, w: 60, h: 10 }, { str: ' ', x: 110, y: 760, w: 300, h: 0 }, { str: String(from + i), x: 410, y: 760, w: 10, h: 10, eol: true }, ...p.items] } })
  assert.equal((await comparePdf(wide('Handbuch', 101), wide('Handbuch', 101))).summary.total, 0)
  assert.equal((await comparePdf(wide('Rechnung Nr.', 1001), wide('Rechnung Nr.', 2001))).summary.total, 4)
})
test('Frei stehende steigende Zahl: nur Seitenzahl, wenn sie zur Seite passt; Nummer in eigener Spalte ist Inhalt [ver0]', async () => {
  const text = Array.from({ length: 30 }, (_, i) => words(7, 700 + i).join(' '))
  // Seiten mit Beschriftung links und Zahl in eigener Spalte; label leer: nur die Zahl; per: Textzeilen je Seite
  const doc = (label: string, from: number, per: number, x: number, cover = 0): CmpPage[] => [...Array.from({ length: cover }, () => page('Deckblatt der Unterlagen')), ...Array.from({ length: Math.ceil(30 / per) }, (_, i): CmpPage => ({ items: [...(label ? [{ str: label, x: 50, y: 770, w: 60, h: 10, eol: true }] : []), { str: String(from + i), x, y: 770, w: 20, h: 10, eol: true }, ...page(...text.slice(i * per, i * per + per)).items] }))]
  for (const label of ['Rechnung', 'Invoice', 'Vertrag', 'Lieferschein', 'Artikel', 'Rechnungs-ID', '']) for (const [a, b] of [[1001, 2001], [1, 5]]) {
    const r = await comparePdf(doc(label, a, 10, 200), doc(label, b, 10, 200))
    assert.deepEqual([brief(r), r.summary.pageNumbers], [[0, 1, 2].map(i => ['changed', String(a + i), String(b + i)]), 0], `${label} ${a}`)
  }
  // Seitenzahlen: gleiche Zählung bei anderem Umbruch, auch als Auszug ab Seite 101; Deckblatt davor
  for (const from of [1, 101]) { const r = await comparePdf(doc('Handbuch', from, 10, 400), doc('Handbuch', from, 6, 400)); assert.equal(r.summary.total, 0); assert.ok(r.summary.pageNumbers > 0) }
  assert.deepEqual(brief(await comparePdf(doc('Handbuch', 1, 10, 400), doc('Handbuch', 1, 10, 400, 1))), [['added', '', 'Deckblatt der Unterlagen']])
  // Nur in einer Datei zählt die Zahl weiter
  const fix = doc('Artikel', 1, 10, 200).map(p => ({ items: p.items.map(i => i.y === 770 && i.x === 200 ? { ...i, str: '1' } : i) }))
  assert.equal((await comparePdf(doc('Artikel', 1, 10, 200), fix)).summary.total, 2)
})
test('Ziffern wandern nicht unbemerkt zwischen Zahlen oder Spalten [ver1]', async () => {
  for (const [a, b] of [['Menge 1 12,00 EUR', 'Menge 11 2,00 EUR'], ['Konto 12 345', 'Konto 123 45'], ['Pos 1. 200,00 EUR', 'Pos 1.200,00 EUR'], ['Saldo 5 -3', 'Saldo 5- 3']]) for (const [x, y] of [[a, b], [b, a]]) assert.ok((await comparePdf([page(x)], [page(y)])).summary.total > 0, `${x} / ${y}`)
  const row = (q: string, p: string, gap: boolean): CmpPage => ({ items: [{ str: 'Schrauben', x: 50, y: 700, w: 50, h: 10 }, { str: ' ', x: 100, y: 700, w: 100, h: 0 }, { str: q, x: 200, y: 700, w: q.length * 5, h: 10 }, ...(gap ? [{ str: ' ', x: 215, y: 700, w: 85, h: 0 }] : []), { str: p, x: 300, y: 700, w: p.length * 5, h: 10, eol: true }] })
  for (const gap of [true, false]) { const r = await comparePdf([row('1', '12,00', gap)], [row('11', '2,00', gap)]); assert.equal(r.summary.total, 1); assert.deepEqual(brief(await comparePdf([row('1', '12,00', gap)], [row('1', '12,00', !gap)])), []) }
  // Gesperrte Wörter und Trennungen ohne Ziffern an der Grenze gelten weiter als gleich
  for (const [a, b] of [['H a l l o Welt', 'Hallo Welt'], ['20 m² Fläche', '20m² Fläche'], ['12 ,00 EUR', '12,00 EUR']]) assert.equal((await comparePdf([page(a)], [page(b)])).summary.total, 0, a)
  assert.deepEqual(softenOps([{ eq: false, a0: 0, a1: 3, b0: 0, b1: 3 }], ['x', '1', '12'], ['x', '11', '2']).map(o => o.eq), [true, false])
})
async function form(value: string, tick = false, o: { pick?: string; note?: string; hide?: boolean } = {}): Promise<CmpPage[]> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), p = doc.addPage([500, 800]), f = doc.getForm()
  words(60, 12).forEach((w, i) => p.drawText(w, { x: 50 + (i % 6) * 65, y: 700 - Math.floor(i / 6) * 14, size: 10, font }))
  const q = f.createTextField('betrag'); q.setText(value); q.addToPage(p, { x: 200, y: 400, width: 150, height: 20 })
  const c = f.createCheckBox('zustimmung'); c.addToPage(p, { x: 200, y: 350, width: 12, height: 12 }); if (tick) c.check()
  const d = f.createDropdown('land'); d.addOptions(['Deutschland', 'Italien']); d.select(o.pick ?? 'Italien'); d.addToPage(p, { x: 200, y: 300, width: 100, height: 20 })
  if (o.note) p.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [20, 700, 40, 720], Contents: PDFString.of(o.note), F: o.hide ? 2 : 0 })))
  const task = getDocument({ data: await doc.save(), verbosity: 0, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' }), pg = await (await task.promise).getPage(1)
  const out = [{ items: cmpItems((await pg.getTextContent()).items), fields: cmpFields(await pg.getAnnotations()) }]
  await task.destroy()
  return out
}
test('Formularwerte, Kästchen und Anmerkungen zählen zum Vergleich [ver2]', async () => {
  const a = await form('100 EUR')
  assert.deepEqual(brief(await comparePdf(a, await form('100 EUR'))), [])
  const r = await comparePdf(a, await form('900 EUR', true, { pick: 'Deutschland', note: 'bitte prüfen'.replace('ü', 'ue') }))
  assert.deepEqual(brief(r).sort(), [['added', '', 'bitte pruefen'], ['changed', '100 EUR', '900 EUR'], ['changed', 'Italien', 'Deutschland'], ['changed', '☐', '☑']].sort())
  assert.deepEqual([r.pairs[0].state, r.summary.total, r.changes.filter(c => c.field === 'note').length], ['changed', 4, 1])
  const spot = r.changes.find(c => c.left?.text === '100 EUR')!.right!; assert.ok(Math.abs(spot.rects[0].x - 200) < 2 && Math.abs(spot.rects[0].y - 400) < 2)
  assert.deepEqual(brief(await comparePdf(a, await form(''))), [['removed', '100 EUR', '']])
  assert.deepEqual(brief(await comparePdf(a, await form('100 EUR', false, { note: 'x', hide: true }))), [], 'verborgene Anmerkung')
  assert.equal((await comparePdf(await form('Abc'), await form('abc'), { case: false })).summary.total, 0)
  // Wert wandert in ein anderes Feld; neue Seite mit Feldern; Obergrenze
  const f = (name: string, value: string, y: number) => ({ kind: 'field' as const, name, value, rect: { x: 50, y, w: 100, h: 20 } }), base = page('Antrag auf Leistung')
  assert.equal((await comparePdf([{ ...base, fields: [f('a', '5', 500), f('b', '', 400)] }], [{ ...base, fields: [f('a', '', 500), f('b', '5', 400)] }])).summary.total, 2)
  assert.deepEqual(brief(await comparePdf([{ ...base, fields: [f('a', '5', 500)] }], [{ ...base, fields: [f('umbenannt', '5', 500)] }])), [])
  const many = Array.from({ length: 30 }, (_, i) => f(`f${i}`, String(i), 700 - i * 20)), cut = await comparePdf([{ ...base, fields: many }], [{ ...base, fields: many.map(x => ({ ...x, value: 'neu' })) }], { max: 5 })
  assert.deepEqual([cut.changes.length, cut.cut, cut.summary.changed], [5, true, 30])
  // Scan mit Feldern bleibt ein Bildvergleich, meldet die Werte aber zusätzlich
  const scan = await comparePdf([{ items: [], picture: true, fields: [f('a', '1', 500)] }], [{ items: [], picture: true, fields: [f('a', '2', 500)] }])
  assert.deepEqual([scan.pairs[0].mode, brief(scan)], ['picture', [['changed', '1', '2']]])
})
test('Durch Umbruch auf die nächste Seite gerutschte Felder und Anmerkungen sind keine Änderung [ver2]', async () => {
  type F = NonNullable<CmpPage['fields']>[number]
  const lines = Array.from({ length: 80 }, (_, i) => words(5, 900 + i).join(' '))
  // Felder hängen an einer Zeile und wandern mit ihr
  const doc = (extra: number, at: [number, F['kind'], string, string][]): CmpPage[] => {
    const all = [...Array.from({ length: extra }, (_, i) => `Neue Zeile ${'abcdef'[i]}`), ...lines]
    return Array.from({ length: Math.ceil(all.length / 40) }, (_, p) => ({ ...page(...all.slice(p * 40, p * 40 + 40)), fields: at.filter(f => Math.floor((f[0] + extra) / 40) === p).map(([line, kind, name, value]) => ({ kind, name, value, rect: { x: 300, y: 700 - 20 * ((line + extra) % 40), w: 100, h: 14 } })) }))
  }
  const own = (r: Awaited<ReturnType<typeof comparePdf>>) => r.changes.filter(c => c.field).map(c => [c.kind, c.left?.page, c.left?.text, c.right?.page, c.right?.text])
  const a = doc(0, [[38, 'field', 'Betrag', '100 EUR'], [39, 'field', 'Ort', 'Berlin'], [39, 'note', 'Text', 'bitte klären'], [2, 'field', 'Name', 'Muster']])
  assert.deepEqual(own(await comparePdf(a, doc(3, [[38, 'field', 'Betrag', '100 EUR'], [39, 'field', 'Ort', 'Berlin'], [39, 'note', 'Text', 'bitte klären'], [2, 'field', 'Name', 'Muster']]))), [])
  // Anderer Wert: eine Änderung mit beiden Seiten; geleert: entfernt, mit der Stelle auf der neuen Seite
  const r = await comparePdf(a, doc(3, [[38, 'field', 'Betrag', '900 EUR'], [39, 'field', 'Ort', ''], [39, 'note', 'Text', 'erledigt'], [2, 'field', 'Name', 'Muster']]))
  assert.deepEqual(own(r).sort(), [['added', undefined, undefined, 1, 'erledigt'], ['changed', 0, '100 EUR', 1, '900 EUR'], ['removed', 0, 'Berlin', undefined, undefined], ['removed', 0, 'bitte klären', undefined, undefined]].sort())
  assert.equal(r.changes.find(c => c.left?.text === 'Berlin')!.at!.page, 1)
  assert.equal(r.summary.total, r.changes.length)
  // Ohne Umbruch auf eine andere Seite: Anmerkungen und mehrfach vergebene Namen bleiben eine Änderung
  assert.equal(own(await comparePdf(doc(0, [[5, 'note', 'Text', 'geprüft']]), doc(0, [[45, 'note', 'Text', 'geprüft']]))).length, 2)
  assert.equal(own(await comparePdf(doc(0, [[5, 'field', 'Summe', '1'], [45, 'field', 'Summe', '2']]), doc(0, [[5, 'field', 'Summe', '2'], [45, 'field', 'Summe', '1']]))).length, 2)
  assert.equal(own(await comparePdf(doc(0, [[5, 'field', 'Summe', '1']]), doc(0, []))).length, 1)
})
test('Liste: abweichende Bilder auch bei Textseiten, Umfang des Vergleichs benannt [ver2]', async () => {
  const doc = [page(...words(30, 1)), page(...words(30, 2)), { items: [], picture: true }], r = await comparePdf(doc, doc), none = new Map<number, CmpDiff>()
  assert.deepEqual([cmpEntries(r, none), cmpScope(r, none)], [[], { picture: 0, textOnly: 2, open: 1, low: 0 }])
  const box = [{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }], d = new Map<number, CmpDiff>([[0, { left: [], right: [] }], [1, { left: box, right: box }], [2, 'bad']])
  assert.deepEqual([cmpEntries(r, d), cmpScope(r, d)], [[{ pair: 1 }, { pair: 2 }], { picture: 3, textOnly: 0, open: 0, low: 0 }])
})
test('Nach einem Umbruch zeigt die Ansicht rechts die Seite, auf der die Stelle liegt [ver4]', async () => {
  const lines = Array.from({ length: 120 }, (_, i) => words(4, 500 + i).join(' ') + ` ende${i}z`), split = (l: string[]) => Array.from({ length: Math.ceil(l.length / 40) }, (_, i) => page(...l.slice(i * 40, i * 40 + 40)))
  const next = [...Array.from({ length: 12 }, (_, i) => `neu${i}a neu${i}b`), ...lines]; next[12 + 35] = next[12 + 35].replace('ende35z', 'ANDERS')
  const r = await comparePdf(split(lines), split(next)), e = cmpEntries(r, new Map()).find(x => x.change!.right?.text === 'ANDERS')!, p = r.pairs[e.pair]
  assert.deepEqual([[p.left, p.right], cmpShown(p, e.change), cmpShown(p)], [[0, 0], { left: 0, right: 1 }, { left: 0, right: 0 }])
  const at = { page: 2, rects: [] }; assert.deepEqual(cmpShown({ left: 1, right: 1, state: 'changed', mode: 'text', why: 'text' }, { kind: 'removed', left: { page: 1, rects: [], text: 'x' }, at }), { left: 1, right: 2 })
})
test('Seiten eingefügt, entfernt und verschoben', async () => {
  const p = Array.from({ length: 7 }, (_, i) => words(150, 40 + i)), join = (l: string[][]) => l.flatMap((x, i) => i ? ['\f', ...x] : x)
  const a = await make(join(p.slice(0, 6)))
  const add = await comparePdf(a, await make(join([p[0], p[1], p[6], ...p.slice(2, 6)])))
  assert.deepEqual([add.summary.pages.added, add.pairs[2].state, add.pairs[2].right, add.changes.length, add.changes[0].kind], [1, 'added', 2, 1, 'added'])
  const del = await comparePdf(a, await make(join([p[0], ...p.slice(2, 6)])))
  assert.deepEqual([del.summary.pages.removed, del.pairs[1].state, del.pairs[1].left], [1, 'removed', 1])
  const p1 = p[1].slice(); p1[70] = 'GEAENDERT'
  const mv = await comparePdf(a, await make(join([p[0], p[2], p[3], p[4], p1, p[5]])))
  assert.deepEqual([mv.summary.pages.moved, mv.pairs.find(x => x.moved), brief(mv)], [1, { left: 1, right: 4, state: 'changed', mode: 'text', why: 'text', moved: true }, [['changed', p[1][70], 'GEAENDERT']]])
})
test('Schreibweise: Groß/klein und Satzzeichen wählbar; Ligaturen, weiche Trennstriche und Leerzeichen zählen nie', async () => {
  const a = [page('Der Ofen, kühl und fertig. Maß 1.5 m²')], b = [page('der ofen kühl und fertig Maß 1.5 m²')]
  assert.equal((await comparePdf(a, b)).summary.total > 0, true)
  assert.equal((await comparePdf(a, b, { case: false, punctuation: false })).summary.total, 0)
  assert.equal((await comparePdf(a, b, { case: false })).summary.total, 2)
  // Häkchen sind Inhalt, Aufzählungszeichen nicht [ver5]
  for (const [x, y] of [['☑', '☐'], ['☒', '☐'], ['✓', '✗']]) assert.equal((await comparePdf([page(`Zustimmung ${x} erteilt`)], [page(`Zustimmung ${y} erteilt`)], { punctuation: false })).summary.total, 1)
  assert.equal((await comparePdf([page('■ Punkt eins')], [page('● Punkt eins')], { punctuation: false })).summary.total, 0)
  const same = [page('Der O\uFB00en ist\u00A0gross\u00ADartig. E-Mail-', 'Adresse und Ver-', 'bindung, H a l l o')], other = [page('Der  Offen ist grossartig. E-Mail-Adresse', 'und Verbindung, Hallo')]
  assert.deepEqual(brief(await comparePdf(same, other)), [])
  assert.deepEqual(brief(await comparePdf([page('Fläche 20 m²')], [page('Fläche 20 m2')])), [['changed', 'm²', 'm2']])
  assert.deepEqual(brief(await comparePdf([page('Betrag -5 Euro')], [page('Betrag 5 Euro')], { punctuation: false })), [['changed', '-5', '5']])
  assert.deepEqual(brief(await comparePdf([page('Vor- und Nachteile, Vor-', 'und Nachteile')], [page('Vor- und Nachteile, Vor- und Nachteile')])), [])
})
test('Gedrehte Seiten und verschobener CropBox: Text bleibt lesbar, Rechtecke folgen der Schreibrichtung', async () => {
  const list = words(200, 8), next = list.slice(); next[100] = 'ERSATZWORT'
  const r = await comparePdf(await make(list, { rot: 90 }), await make(next, { crop: 100 }))
  assert.equal(r.changes.length, 1)
  const [l, q] = [r.changes[0].left!.rects[0], r.changes[0].right!.rects[0]]
  assert.ok(l.h > l.w && q.w > q.h, 'gedreht hochkant, sonst quer'); assert.ok(q.x >= 150)
})
test('Seiten ohne Text: nach Aussehen zugeordnet, Scan gegen Textseite als Bild, unlesbare Schrift gemeldet', async () => {
  const pic = (n: number): CmpPage => ({ items: [], picture: true, look: new Uint8Array(256).map((_, i) => (i * n * 37) % 256) })
  const r = await comparePdf([pic(1), pic(2), pic(3)], [pic(1), pic(5), pic(2), pic(3)])
  assert.deepEqual(r.pairs.map(p => [p.left, p.right, p.state]), [[0, 0, 'look'], [undefined, 1, 'added'], [1, 2, 'look'], [2, 3, 'look']])
  const one = await comparePdf([page(...words(30))], [pic(1)])
  assert.deepEqual([one.pairs[0].mode, one.pairs[0].why, one.changes.length, one.summary.oneSidedWords], ['picture', 'oneSided', 0, 30])
  const bad = await comparePdf([page('\uE001\uE002\uE003 \uE004')], [page('\uE001\uE002\uE005 \uE004')])
  assert.deepEqual([bad.summary.garbled, bad.pairs[0].why], [{ left: [0], right: [0] }, 'garbled'])
  assert.equal(chooseMode(page('Maßstab 1:50'), { ...page('Maßstab 1:20'), picture: true }).why, 'drawing'); assert.equal(chooseMode(page('Text'), page('Text')).mode, 'text'); assert.equal(chooseMode({ items: [] }, undefined).why, 'noText')
})
test('Obergrenze wird gemeldet, Zusammenfassung zählt alles; leere Dateien und Abbruch', async () => {
  const list = words(600, 6), r = await comparePdf([page(list.join(' '))], [page(list.map((w, i) => i % 10 ? w : `X${i}`).join(' '))], { max: 7 })
  assert.deepEqual([r.changes.length, r.cut, r.summary.changed], [7, true, 60])
  assert.deepEqual((await comparePdf([], [])).pairs, [])
  assert.deepEqual((await comparePdf([], [page('neu')])).pairs[0].state, 'added')
  const stop = new AbortController(); stop.abort()
  await assert.rejects(comparePdf([page('a')], [page('b')], { signal: stop.signal }), { name: 'AbortError' })
})
test('Tausende Seiten: Zuordnung bleibt schnell', async () => {
  const a = Array.from({ length: 3000 }, (_, i) => page(...Array.from({ length: 5 }, (_, k) => words(12, i * 7 + k + 1).join(' ')), `- ${i + 1} -`)), b = [...a.slice(0, 1000), page(words(60, 99999).join(' ')), ...a.slice(1000)]
  const t = cpuMs(), r = await comparePdf(a, b)
  assert.deepEqual([r.summary.pages.added, r.pairs.length], [1, 3001]); assert.ok(cpuMs(t) < 45000, `${cpuMs(t)} ms`)
})

// ---------------------------------------------------------------- Bilder
const blank = (w: number, h: number): Pixels => ({ px: new Uint8ClampedArray(w * h * 4).fill(255), w, h })
const rect = (m: Pixels, x: number, y: number, w: number, h: number, v = 0) => { for (let q = y; q < y + h; q++) for (let p = x; p < x + w; p++) m.px.fill(v, (q * m.w + p) * 4, (q * m.w + p) * 4 + 3) }
function sheet(w = 1400, h = 1800, dx = 0, dy = 0) { const m = blank(w, h), r = rng(2); for (let y = 100; y < 1600; y += 30) for (let x = 100; x < 1250; x += 14) if (r() < 0.8) rect(m, x + dx, y + dy, 3 + Math.floor(r() * 6), 14); return m }
test('Bildvergleich: gleich, Rauschen, Versatz und Rundung ohne Befund; Änderungen als Bereiche', () => {
  const a = sheet()
  assert.deepEqual(imageDiff(a, sheet()).rects, [])
  const noisy = sheet(), r = rng(3); for (let i = 0; i < noisy.px.length; i++) if (i % 4 < 3) noisy.px[i] += (r() - 0.5) * 60
  assert.deepEqual(imageDiff(a, noisy).rects, [])
  const off = imageDiff(a, sheet(1402, 1801, 7, -5)); assert.deepEqual([off.shift, off.rects], [{ x: 7, y: -5 }, []])
  const c = sheet(); rect(c, 600, 1700, 80, 1); rect(c, 300, 40, 40, 20, 120); rect(c, 900, 1750, 1, 1)
  assert.deepEqual(imageDiff(a, c).rects, [{ x: 300, y: 40, w: 40, h: 20 }, { x: 600, y: 1700, w: 80, h: 1 }])
  assert.equal(imageDiff(a, blank(1800, 1400)).size, true)
  assert.equal(imageDiff(blank(100, 100), { px: new Uint8Array(40000), w: 100, h: 100 }).rects.length, 0, 'durchsichtig gilt als weiß')
  assert.equal(lookOf(a).length, 256)
})
/** Ziffer aus Strichen, 8 pt, mit Kantenglättung; Maße in Punkt */
function digit(which: '3' | '8' | '6' | '5', dpi: number, off = 0): Pixels {
  const k = dpi / 72, m = blank(Math.ceil(12 * k), Math.ceil(12 * k)), arc = (cy: number, from: number, to: number, r = 1.4) => Array.from({ length: 41 }, (_, i) => { const a = (from + (to - from) * i / 40) * Math.PI / 180; return [6 + r * 1.15 * Math.cos(a), cy + r * Math.sin(a)] })
  const lines = which === '8' ? [arc(4.6, 0, 360, 1.25), arc(7.3, 0, 360, 1.45)] : which === '3' ? [arc(4.6, -160, 90, 1.25), arc(7.3, -90, 160, 1.45)] : which === '6' ? [arc(7.3, 0, 360, 1.45), [[4.35, 7.3], [4.5, 5.2], [5.4, 3.5], [6.6, 3.4], [7.5, 4.2]]] : [arc(7.3, -130, 160, 1.45), [[4.9, 6.2], [5.2, 3.4], [7.5, 3.4]]]
  const pen = 0.36, S = 6
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    let hit = 0
    for (let q = 0; q < S; q++) for (let p = 0; p < S; p++) {
      const X = (x + (p + 0.5) / S) / k - off, Y = (y + (q + 0.5) / S) / k - off
      if (lines.some(l => l.some((b, i) => { if (!i) return false; const a = l[i - 1], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((X - a[0]) * dx + (Y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(X - a[0] - t * dx, Y - a[1] - t * dy) < pen }))) hit++
    }
    m.px.fill(255 - Math.round(hit * 255 / (S * S)), (y * m.w + x) * 4, (y * m.w + x) * 4 + 3)
  }
  return m
}
test('Bildvergleich: geänderte Ziffer in kleiner Schrift fällt bei der verwendeten Auflösung auf [ver3]', () => {
  for (const off of [0, 0.1, 0.2]) {
    for (const [a, b] of [['3', '8'], ['6', '8'], ['5', '6']] as const) assert.ok(imageDiff(digit(a, CMP_IMAGE.dpi, off), digit(b, CMP_IMAGE.dpi, off), CMP_IMAGE).rects.length, `${a} ${b} ${off}`)
    assert.deepEqual(imageDiff(digit('8', CMP_IMAGE.dpi, off), digit('8', CMP_IMAGE.dpi, off + 0.1), CMP_IMAGE).rects, [], 'gleiche Ziffer, um einen Bruchteil versetzt')
  }
  assert.ok([['3', '8'], ['6', '8'], ['5', '6']].some(([a, b]) => !imageDiff(digit(a as '3', 100), digit(b as '8', 100)).rects.length), 'bei 100 dpi nicht')
})
const SIX = ['9852124899', '8101210189', '2049993049', '0399998009', '0799999789', '0998789999', '1820001799', '1115530079', '0289995019', '0699999107', '0899999306', '0899999306', '0599999108', '0189996029', '3015740079']
const EIGHT = ['9731136999', '6001200499', '0069981069', '0399995039', '0499996029', '0199994049', '3026640189', '9300001899', '2025530179', '0399996019', '0899999207', '1999999306', '0899999206', '0499997019', '1036740069']
test('Bildvergleich: A3 ungekürzt, gröbere Seiten gemeldet, schwache zusammenhängende Abweichung erkannt [ver3]', async () => {
  assert.ok(Math.sqrt(CMP_IMAGE.maxPixels / (297 * 420 / 25.4 ** 2)) >= CMP_IMAGE.dpi, 'A3 wird nicht verkleinert')
  assert.deepEqual([cmpLow(200), cmpLow(199), cmpLow(143)], [false, false, true])
  const pic: CmpPage = { items: [], picture: true }, r = await comparePdf([pic, pic], [pic, pic]), none = { left: [], right: [] }
  assert.equal(cmpScope(r, new Map<number, CmpDiff>([[0, none], [1, { ...none, low: true }]])).low, 1)
  // 6 und 8 in Arial 8 pt bei 200 dpi (Helligkeit je Bildpunkt / 28): Jeder Punkt liegt im Bereich seiner Nachbarn, die Schwärzung nicht
  const put = (rows: string[], tone = (v: number) => v) => { const m = blank(80, 80); rect(m, 0, 0, 80, 80, tone(255)); rows.forEach((l, y) => [...l].forEach((c, x) => rect(m, 30 + x, 30 + y, 1, 1, tone(c === '9' ? 255 : Number(c) * 28)))); return m }
  assert.equal(imageDiff(put(SIX), put(EIGHT), CMP_IMAGE).rects.length, 1)
  assert.deepEqual(imageDiff(put(SIX), put(SIX, v => v * 0.92 + 5), CMP_IMAGE).rects, [], 'Papier dunkler, Kontrast geringer')
})
test('Bildvergleich: A3 mit 200 dpi im Zeitrahmen', () => {
  const a = sheet(2339, 3307), b = sheet(2339, 3307); rect(b, 2000, 3000, 6, 6)
  imageDiff(a, b, CMP_IMAGE); const t = cpuMs(), r = imageDiff(a, b, CMP_IMAGE), ms = cpuMs(t)
  assert.deepEqual(r.rects, [{ x: 2000, y: 3000, w: 6, h: 6 }]); assert.ok(ms < 9000, `${ms} ms`)
})
test('Bildvergleich: 2,5 Megapixel im Zeitrahmen, viele Bereiche werden zusammengefasst statt verworfen', () => {
  const a = sheet(), b = blank(1400, 1800)
  for (const [x, y] of [[a, sheet()], [a, b], [b, { ...b, px: b.px.slice().fill(0).map((_, i) => i % 4 === 3 ? 255 : 0) }]] as const) { imageDiff(x, y); const t = cpuMs(); imageDiff(x, y); const ms = cpuMs(t); assert.ok(ms < 3000, `${ms} ms`) }
  const dots = blank(1400, 1800); let n = 0; for (let y = 20; y < 1780; y += 60) for (let x = 20; x < 1380; x += 60) { rect(dots, x, y, 4, 4); n++ }
  const r = imageDiff(b, dots, { max: 100 }); assert.ok(n > 100 && r.rects.length <= 100 && r.rects.length > 0)
  for (let y = 20; y < 1780; y += 60) for (let x = 20; x < 1380; x += 60) assert.ok(r.rects.some(q => x >= q.x && y >= q.y && x + 4 <= q.x + q.w && y + 4 <= q.y + q.h))
})
// [/feature:pdfconvert]
