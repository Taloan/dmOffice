// [feature:pdfconvert]
// PDF in ein dmOffice-Dokument: Aufbau der Seite (layout.ts) und Dokument (toDoc.ts)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { getDocument, OPS as REAL } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Node } from 'prosemirror-model'
import { TableMap } from 'prosemirror-tables'
import { readDoc } from '../src/office/doc/format.ts'
import { OPS } from '../src/pdf/layout.ts'
import { joinLines, PdfDocError, pdfToDoc, type PdfToDocOptions } from '../src/pdf/toDoc.ts'
import { cpuMs } from './cputime.ts'

// ---------------------------------------------------------------- Hilfen

const lib = join(import.meta.dirname, '../node_modules/pdfjs-dist').replace(/\\/g, '/')
const open = (b: Uint8Array) => getDocument({ data: b.slice(), verbosity: 0, cMapUrl: `${lib}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${lib}/standard_fonts/`, isEvalSupported: false }).promise
type Res = Awaited<ReturnType<typeof pdfToDoc>>
const PAGES = new WeakMap<Uint8Array, number>()
async function convert(b: Uint8Array, o: Partial<PdfToDocOptions> = {}): Promise<Res> {
  const pdf = await open(b); PAGES.set(b, pdf.numPages)
  try { const r = await pdfToDoc(pdf as never, b, { lang: 'de', ...o }); check(r); return r } finally { await pdf.loadingTask.destroy() }
}
/** Datei lesbar, jede Tabelle ohne Lücken und Überschneidungen */
function check(r: Res) {
  assert.equal(readDoc(r.text).doc.toJSON().type, 'doc')
  r.doc.doc.descendants(n => { if (n.type.name === 'table') assert.deepEqual(TableMap.get(n).problems, null) })
}
/** Kurzform: Absatz p, Titel T, Überschrift h1, Liste ul/ol(…), Tabelle, Bild */
const inl = (n: Node) => { let s = ''; n.forEach(c => { s += c.type.name === 'br' ? '⏎' : c.type.name === 'image' ? `[img ${c.attrs.width}]` : c.marks.filter(m => m.type.name !== 'size').reduce((t, m) => `<${({ bold: 'b', italic: 'i', underline: 'u', strike: 's', sup: 'sup', sub: 'sub', link: 'a' } as Record<string, string>)[m.type.name]}>${t}</>`, c.text ?? '') }); return s }
const kids = (n: Node, f = show) => { const l: string[] = []; n.forEach(c => { l.push(f(c)) }); return l }
function show(n: Node): string {
  switch (n.type.name) {
    case 'paragraph': return inl(n)
    case 'title': return 'T:' + inl(n)
    case 'heading': return `h${n.attrs.level}:${inl(n)}`
    case 'bullet_list': return `ul(${kids(n).join(' | ')})`
    case 'ordered_list': return `ol${n.attrs.order}(${kids(n).join(' | ')})`
    case 'table': return `table[${kids(n).join(' / ')}]`
    case 'table_row': return kids(n).join(' ; ')
    case 'table_cell': case 'table_header': return (n.type.name === 'table_header' ? '!' : '') + (n.attrs.colspan > 1 ? `c${n.attrs.colspan}:` : '') + (n.attrs.rowspan > 1 ? `r${n.attrs.rowspan}:` : '') + kids(n).join('¶')
    case 'list_item': return kids(n).join('¶')
    default: return `{${n.type.name}}`
  }
}
const blocks = (r: Res) => kids(r.doc.doc)
const noteOf = (r: Res, k: string) => r.notes.find(n => n.k === k)?.n ?? 0

/** Alle Wörter des Dokuments samt Kopf- und Fußzeile, Listennummern und Beschriftungen im Bild */
function docWords(d: Node, pages = 0): string[] {
  const out: string[] = []
  const walk = (n: Node, no?: number) => {
    if (no !== undefined) out.push(String(no))
    if (n.isTextblock) { let s = ''; n.forEach(c => { s += c.isText ? c.marks.some(m => /^su[pb]$/.test(m.type.name)) ? ` ${c.text} ` : c.text : c.type.name === 'image' ? ` ${/^(Seite|Page) \d+$/.test(c.attrs.alt) ? '' : c.attrs.alt} ` : ' ' }); out.push(...words(s)); return }
    n.forEach((c, _, i) => walk(c, n.type.name === 'ordered_list' ? n.attrs.order + i : undefined))
  }
  walk(d)
  // Die Seitenzahl steht als Feld in der Kopf- oder Fußzeile
  if (/\{pages?\}/.test(JSON.stringify([d.attrs.head, d.attrs.foot]))) for (let i = 1; i <= pages; i++) out.push(String(i))
  for (const b of [d.attrs.head, d.attrs.foot]) if (b) out.push(...words([b.l, b.c, b.r].join(' ').replace(/\{pages?\}/g, ' ')))
  return out
}
const words = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\u00AD/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
/** Wörter der PDF, unabhängig von layout.ts aus pdf.js gelesen */
async function pdfWords(b: Uint8Array): Promise<string[]> {
  const pdf = await open(b), out: string[] = []
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i)
      let s = '', end: number[] | null = null
      for (const x of (await p.getTextContent()).items as any[]) {
        // pdf.js meldet Sprünge nach links nicht als Umbruch
        const [a, b, , , e, f] = x.transform, h = x.height || Math.hypot(a, b)
        if (x.str && end && (b || Math.abs(e - end[0]) > 0.15 * h || Math.abs(f - end[1]) > 0.05 * h)) s += ' '
        s += x.str + (x.hasEOL ? '\n' : '')
        if (x.str) end = [e + x.width, f]
      }
      out.push(...words(s)); p.cleanup()
    }
  } finally { await pdf.loadingTask.destroy() }
  return out
}
/** missing: Wörter, die gar nicht mehr vorkommen; fewer: seltener als in der PDF. Zerlegte und verbundene Wörter (Trennung am Zeilenende) zählen über ihre Buchstaben. */
function compare(pdf: string[], doc: string[]) {
  const count = (l: string[]) => { const m = new Map<string, number>(); for (const w of l) m.set(w, (m.get(w) ?? 0) + 1); return m }
  const a = count(pdf), b = count(doc), missing: string[] = [], fewer: string[] = [], all = doc.join('')
  for (const [w, n] of a) { const m = b.get(w) ?? 0; if (!m) { if (!all.includes(w)) missing.push(w) } else if (m < n) fewer.push(w) }
  const letters = (l: string[]) => { const m = new Map<string, number>(); for (const w of l) for (const c of w) m.set(c, (m.get(c) ?? 0) + 1); return m }
  const x = letters(pdf), y = letters(doc)
  let lost = 0, total = 0
  for (const [c, n] of x) { total += n; lost += Math.max(0, n - (y.get(c) ?? 0)) }
  return { missing, fewer, lost, total }
}

// ---------------------------------------------------------------- PDF von Hand

type Obj = string | [string, string]
/** Datei aus rohen Objekten, wie in pdfRough.test.ts */
function raw(objs: Record<number, Obj>, root = '1 0 R'): Uint8Array {
  let s = '%PDF-1.7\n'
  const at: Record<number, number> = {}, max = Math.max(...Object.keys(objs).map(Number))
  for (const [n, o] of Object.entries(objs)) { at[+n] = s.length; s += `${n} 0 obj\n${typeof o === 'string' ? o : `<<${o[0]}/Length ${o[1].length}>>\nstream\n${o[1]}\nendstream`}\nendobj\n` }
  const x = s.length
  s += `xref\n0 ${max + 1}\n0000000000 65535 f \n` + Array.from({ length: max }, (_, i) => at[i + 1] === undefined ? '0000000000 65535 f \n' : `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')
  return Uint8Array.from(Buffer.from(`${s}trailer\n<</Size ${max + 1}/Root ${root}>>\nstartxref\n${x}\n%%EOF\n`, 'latin1'))
}
const WIN: Record<string, string> = { '•': '\x95', '–': '\x96', '€': '\x80', '„': '\x84', '“': '\x93', '’': '\x92' }
const esc = (s: string) => s.replace(/[•–€„“’]/g, c => WIN[c]).replace(/[\\()]/g, '\\$&')
/** Text an einer Stelle; F1 normal, F2 fett, F3 kursiv */
const T = (x: number, y: number, s: string, size = 11, f = 'F1', more = '') => `BT /${f} ${size} Tf ${more} 1 0 0 1 ${x} ${y} Tm (${esc(s)}) Tj ET\n`
const L = (x0: number, y0: number, x1: number, y1: number) => `${x0} ${y0} m ${x1} ${y1} l S\n`
const lines = (x: number, y: number, l: string[], size = 11, step = 13.5, f = 'F1') => l.map((s, i) => T(x, y - i * step, s, size, f)).join('')
const IM = (x: number, y: number, w: number, h: number) => `q ${w} 0 0 ${h} ${x} ${y} cm /Im Do Q\n`
interface PageDef { c: string; box?: string; more?: string }
function pdf(pages: (string | PageDef)[], o: { cat?: string; tree?: string; extra?: Record<number, Obj> } = {}): Uint8Array {
  const font = (b: string) => `<</Type/Font/Subtype/Type1/BaseFont/${b}/Encoding/WinAnsiEncoding>>`
  const objs: Record<number, Obj> = {
    1: `<</Type/Catalog/Pages 2 0 R${o.cat ?? ''}>>`, 3: font('Helvetica'), 4: font('Helvetica-Bold'), 5: font('Helvetica-Oblique'),
    6: ['/Type/XObject/Subtype/Image/Width 2/Height 2/ColorSpace/DeviceRGB/BitsPerComponent 8', 'abcdefghijkl'], ...o.extra,
    2: `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${100 + 2 * i} 0 R`).join(' ')}]/Resources<</Font<</F1 3 0 R/F2 4 0 R/F3 5 0 R>>/XObject<</Im 6 0 R>>>>/MediaBox[0 0 595 842]>>`,
  }
  pages.forEach((p, i) => { const d = typeof p === 'string' ? { c: p } : p; objs[100 + 2 * i] = `<</Type/Page/Parent 2 0 R/Contents ${101 + 2 * i} 0 R${d.box ?? ''}${d.more ?? ''}>>`; objs[101 + 2 * i] = ['', d.c] })
  return raw(objs)
}
const crop: NonNullable<PdfToDocOptions['crop']> = async (p, r, dpi) => ({ mime: 'image/png', data: Uint8Array.from([p, ...[r.x, r.y, r.w, r.h].map(v => Math.round(v) & 255), dpi & 255]), width: 1, height: 1 })
/** Umwandeln und prüfen, dass kein Wort fehlt */
async function ok(b: Uint8Array, o: Partial<PdfToDocOptions> = {}): Promise<Res> {
  const r = await convert(b, o), c = compare(await pdfWords(b), docWords(r.doc.doc, PAGES.get(b)))
  assert.deepEqual(c.missing, []); return r
}
const LONG = ['Der erste Absatz geht über mehrere Zeilen und füllt die Breite der Seite', 'fast vollständig aus, damit die Erkennung ihn als Fließtext behandelt und', 'die Zeilen wieder zu einem Absatz verbindet, wie er einmal war.']

// ---------------------------------------------------------------- Prüfungen

test('Befehlsnummern stimmen mit pdf.js überein', () => { for (const [k, v] of Object.entries(OPS)) assert.equal((REAL as Record<string, number>)[k], v, k) })

test('Absätze: Zeilen verbunden, Trennung am Zeilenende aufgelöst, echte Bindestriche bleiben', async () => {
  const r = await ok(pdf([lines(70, 760, LONG) + lines(70, 700, ['Hier steht ein sehr langer Satz mit einer Tren-', 'nung am Ende der Zeile und danach folgt noch eine E-', 'Mail an die Leute, dazu der Hinweis auf alle Haupt-', 'und Nebenfächer, die auf dieser Seite vorkommen.'])]))
  assert.deepEqual(blocks(r), [LONG.join(' '), 'Hier steht ein sehr langer Satz mit einer Trennung am Ende der Zeile und danach folgt noch eine E-Mail an die Leute, dazu der Hinweis auf alle Haupt- und Nebenfächer, die auf dieser Seite vorkommen.'])
})
test('Bindestrich: der übrige Text entscheidet', () => {
  const w = new Set(['online-shop', 'baum'])
  assert.deepEqual(joinLines('der Online-', 'shop', w), { cut: false, sep: '' })
  assert.deepEqual(joinLines('weich\u00AD', 'er', w), { cut: true, sep: '' })
  assert.deepEqual(joinLines('Jahre 2020-', '2024', w), { cut: false, sep: '' })
  assert.deepEqual(joinLines('https://a.de/haupt-', 'seite', w), { cut: false, sep: '' })
  assert.deepEqual(joinLines('Import-', 'oder Export', w), { cut: false, sep: ' ' })
  assert.deepEqual(joinLines('ein Satz', 'geht weiter', w), { cut: false, sep: ' ' })
})
test('kurze Zeilen untereinander (Anschrift) behalten ihre Umbrüche', async () => {
  const r = await ok(pdf([lines(70, 760, ['Muster GmbH', 'Musterweg 1', '12345 Musterstadt']) + lines(70, 680, LONG)]))
  assert.deepEqual(blocks(r), ['Muster GmbH⏎Musterweg 1⏎12345 Musterstadt', LONG.join(' ')])
})
test('Zwei und drei Spalten mit durchgehender Überschrift', async () => {
  const col = (k: string, n = 8) => Array.from({ length: n }, (_, i) => `${k}${i + 1} steht hier in der Spalte und ${i === n - 1 ? 'Schluss.' : 'füllt sie'}`)
  const r = await ok(pdf([T(70, 780, 'Überschrift über beide Spalten der Seite', 20, 'F2') + lines(70, 740, col('a')) + lines(320, 740, col('b')) + T(70, 600, 'Ein durchgehender Satz unter den beiden Spalten, der über die ganze Breite der Seite läuft.')]))
  assert.deepEqual(blocks(r), ['h1:Überschrift über beide Spalten der Seite', col('a').join(' '), col('b').join(' '), 'Ein durchgehender Satz unter den beiden Spalten, der über die ganze Breite der Seite läuft.'])
  const s = (k: string) => Array.from({ length: 9 }, (_, i) => `${k}${i + 1} in schmaler Spalte${i === 8 ? '.' : ' hier'}`)
  const r3 = await ok(pdf([lines(60, 740, s('a'), 10) + lines(225, 740, s('b'), 10) + lines(390, 740, s('c'), 10)]))
  assert.deepEqual(blocks(r3), [s('a').join(' '), s('b').join(' '), s('c').join(' ')])
})
test('Überschriften nach Größe, Fettdruck und Gliederung', async () => {
  const c = T(70, 790, 'Titel des Dokuments', 26, 'F2') + T(70, 740, '1 Erstes Kapitel', 18, 'F2') + lines(70, 715, LONG) + T(70, 650, 'Fette Zwischenzeile', 11, 'F2') + lines(70, 630, LONG) + T(70, 560, '2 Zweites Kapitel', 18, 'F2') + lines(70, 535, LONG)
  assert.deepEqual(blocks(await ok(pdf([c]))).filter(x => /^(T|h\d):/.test(x)), ['T:Titel des Dokuments', 'h1:1 Erstes Kapitel', 'h2:Fette Zwischenzeile', 'h1:2 Zweites Kapitel'])
  const extra = { 20: '<</Type/Outlines/First 21 0 R/Last 21 0 R/Count 2>>', 21: '<</Title(Erstes Kapitel)/Parent 20 0 R/Dest[100 0 R/Fit]/First 22 0 R/Last 22 0 R/Count 1>>', 22: '<</Title(Normale Zeile)/Parent 21 0 R/Dest[100 0 R/Fit]>>' }
  const r = await ok(pdf([T(70, 740, '1 Erstes Kapitel', 18, 'F2') + lines(70, 715, LONG) + T(70, 650, 'Normale Zeile') + lines(70, 625, LONG)], { cat: '/Outlines 20 0 R', extra }))
  assert.deepEqual(blocks(r).filter(x => /^(T|h\d):/.test(x)), ['h1:1 Erstes Kapitel', 'h2:Normale Zeile'])
})
test('Listen: Punkte, Nummern, Ebenen, Zeilenumbruch im Punkt', async () => {
  const li = (y: number, m: string, x: number, s: string) => T(x, y, m) + T(x + 16, y, s)
  const r = await ok(pdf([lines(70, 780, LONG) + li(720, '•', 80, 'Erster Punkt') + li(706, '•', 80, 'Zweiter Punkt mit einem längeren Text, der in der nächsten Zeile unter dem') + T(96, 692, 'Text weitergeht') + li(678, '–', 100, 'innen eins') + li(664, '–', 100, 'innen zwei') + li(650, '•', 80, 'Dritter Punkt')
    + li(620, '3.', 80, 'Nummer drei') + li(606, '4.', 80, 'Nummer vier') + li(592, '5.', 80, 'Nummer fünf') + T(70, 560, 'Am 1. Januar beginnt ein neuer Satz.')]))
  assert.deepEqual(blocks(r).slice(1), ['ul(Erster Punkt | Zweiter Punkt mit einem längeren Text, der in der nächsten Zeile unter dem Text weitergeht¶ul(innen eins | innen zwei) | Dritter Punkt)', 'ol3(Nummer drei | Nummer vier | Nummer fünf)', 'Am 1. Januar beginnt ein neuer Satz.'])
})
test('Datum am Zeilenanfang ist kein Listenpunkt, a) bleibt als Text', async () => {
  const r = await ok(pdf([lines(70, 780, ['Der Vertrag beginnt nach der Unterschrift beider Seiten und gilt dann für uns ab dem', '1. Januar des nächsten Jahres für alle.']) + lines(70, 730, ['a) erste Möglichkeit', 'b) zweite Möglichkeit'])]))
  assert.deepEqual(blocks(r), ['Der Vertrag beginnt nach der Unterschrift beider Seiten und gilt dann für uns ab dem 1. Januar des nächsten Jahres für alle.', 'a) erste Möglichkeit', 'b) zweite Möglichkeit'])
})
test('gezeichnete Aufzählungspunkte', async () => {
  const dot = (y: number) => `80 ${y + 2} 4 4 re f\n`
  assert.deepEqual(blocks(await ok(pdf([[720, 706, 692].map((y, i) => dot(y) + T(96, y, `Punkt ${i + 1} der Liste`)).join('')]))), ['ul(Punkt 1 der Liste | Punkt 2 der Liste | Punkt 3 der Liste)'])
})
test('Tabelle mit Linien und verbundenen Zellen', async () => {
  // 3 Spalten, 3 Zeilen: Kopf über zwei Spalten, erste Spalte über zwei Zeilen
  const g = L(70, 700, 430, 700) + L(70, 670, 430, 670) + L(190, 640, 430, 640) + L(70, 610, 430, 610) + L(70, 610, 70, 700) + L(430, 610, 430, 700) + L(310, 610, 310, 670) + L(190, 610, 190, 700)
  const r = await ok(pdf([lines(70, 780, LONG) + g + T(80, 680, 'Kopf eins', 11, 'F2') + T(200, 680, 'Kopf zwei', 11, 'F2') + T(80, 650, 'über zwei') + T(80, 636, 'Zeilen') + T(200, 650, 'b1') + T(320, 650, 'c1') + T(200, 620, 'b2') + T(320, 620, 'c2')]))
  assert.deepEqual(blocks(r), [LONG.join(' '), 'table[!<b>Kopf eins</> ; !c2:<b>Kopf zwei</> / r2:über zwei⏎Zeilen ; b1 ; c1 / b2 ; c2]'])
})
test('Tabelle ohne Linien nur bei klarer Ausrichtung über drei Zeilen', async () => {
  const row = (y: number, a: string, b: string, c: string, f = 'F1') => T(70, y, a, 11, f) + T(230, y, b, 11, f) + T(400, y, c, 11, f)
  const r = await ok(pdf([lines(70, 780, LONG) + row(700, 'Ware', 'Menge', 'Preis', 'F2') + row(685, 'Apfel', '3', '1,20') + row(670, 'Birne', '14', '2,50') + row(655, 'Kirsche', '5', '4,00') + T(70, 620, 'Danach folgt wieder Text, der nicht zur Tabelle gehört und über die Breite geht.')]))
  assert.deepEqual(blocks(r), [LONG.join(' '), 'table[!<b>Ware</> ; !<b>Menge</> ; !<b>Preis</> / Apfel ; 3 ; 1,20 / Birne ; 14 ; 2,50 / Kirsche ; 5 ; 4,00]', 'Danach folgt wieder Text, der nicht zur Tabelle gehört und über die Breite geht.'])
  assert.ok(!blocks(await ok(pdf([T(70, 700, 'Name') + T(230, 700, 'Muster') + T(70, 685, 'Ort') + T(230, 685, 'Stadt')]))).some(x => x.startsWith('table')))
})
test('Tabelle mit abwechselnd gefüllten Zeilen bleibt eine Tabelle', async () => {
  // Zeilen 30 hoch, drei Spalten; gefüllt ist Zelle für Zelle, weiße Zeilen sind gar nicht oder weiß gezeichnet
  const make = (filled: (r: number) => boolean, rows: string[][], white = false) => rows.map((r, i) => r.map((s, k) => `${filled(i) ? '0.8 0.85 0.95 rg' : '1 g'}\n${filled(i) || white ? `${70 + k * 140} ${670 - i * 30} 140 30 re f\n` : ''}0 g\n` + T(78 + k * 140, 681 - i * 30, s)).join('')).join('')
  const rows = [['Kopf', 'Menge', 'Preis'], ['Apfel', '1', '2,00'], ['Birne', '2', '3,00'], ['Kirsche', '3', '4,00'], ['Pflaume', '4', '5,00']], want = `table[${rows.map(r => r.join(' ; ')).join(' / ')}]`
  const plain = (r: Res) => blocks(r).map(s => s.replace(/!|<b>|<\/>/g, ''))
  for (const white of [false, true]) {
    assert.deepEqual(plain(await ok(pdf([make(i => i % 2 === 0, rows, white)]))), [want])
    // erste und letzte Zeile weiß
    assert.deepEqual(plain(await ok(pdf([make(i => i % 2 === 1, rows, white)]))), [want])
    // gefüllter Kopf direkt über einer gefüllten Zeile, letzte Zeile weiß
    assert.deepEqual(plain(await ok(pdf([make(i => i === 0 || i === 1 || i === 3, rows, white)]))), [want])
  }
  // Fließtext unter der Tabelle gehört nicht dazu, ebenso wenig Text zwischen zwei Tabellen
  assert.deepEqual(plain(await ok(pdf([make(i => i % 2 === 0, rows) + T(70, 535, LONG[0])]))), [want, LONG[0]])
  const two = plain(await ok(pdf([make(i => i !== 1, [rows[0], ['Ein Satz über alle Spalten zwischen zwei Tabellen, der weit läuft', '', ''], rows[1]].map(r => r.map(s => s || ' ')))])))
  assert.equal(two.filter(b => b.startsWith('table')).length, 2)
})
test('Emoji als Bild mit unsichtbarem Text steht nur einmal im Dokument', async () => {
  // Zeichen, die der Schrift fehlen: kleines Bild, darüber Text im Modus 3 mit eigener Zuordnung zu Unicode
  const cmap = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0001> <D83DDE00> <0002> <0041> endbfchar endcmap end end'
  const extra: Record<number, Obj> = {
    30: '<</Type/Font/Subtype/Type0/BaseFont/X/Encoding/Identity-H/DescendantFonts[31 0 R]/ToUnicode 32 0 R>>',
    31: '<</Type/Font/Subtype/CIDFontType2/BaseFont/X/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/DW 1000/FontDescriptor 33 0 R>>',
    32: ['', cmap], 33: '<</Type/FontDescriptor/FontName/X/Flags 4/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>',
  }
  const more = '/Resources<</Font<</F1 3 0 R/F9 30 0 R>>/XObject<</Im 6 0 R>>>>', page = (code: string) => pdf([{ c: T(70, 700, 'Gut gemacht') + IM(138, 697, 12, 12) + `BT /F9 11 Tf 3 Tr 1 0 0 1 138 700 Tm <${code}> Tj ET\n`, more }], { extra })
  assert.deepEqual(blocks(await ok(page('0001'), { crop })), ['Gut gemacht 😀'])
  // Über einem Buchstaben bleibt das Bild
  assert.ok((await ok(page('0002'), { crop })).text.includes('image'))
})
test('Tabelle geht auf der nächsten Seite weiter, Kopf nur einmal', async () => {
  const grid = (y: number, rows: string[][]) => { let s = ''; for (let i = 0; i <= rows.length; i++) s += L(70, y - i * 20, 470, y - i * 20); for (const x of [70, 270, 470]) s += L(x, y, x, y - rows.length * 20); rows.forEach((r, i) => r.forEach((t, k) => { s += T(76 + k * 200, y - 14 - i * 20, t, 11, i ? 'F1' : 'F2') })); return s }
  const r = await ok(pdf([grid(200, [['Ware', 'Preis'], ['A', '1'], ['B', '2']]), grid(780, [['Ware', 'Preis'], ['C', '3']]) + T(70, 700, 'Ende der Liste.')]))
  assert.deepEqual(blocks(r), ['table[!<b>Ware</> ; !<b>Preis</> / A ; 1 / B ; 2 / C ; 3]', 'Ende der Liste.'])
})
test('Kopf- und Fußzeilen mit Seitenzahl wandern an ihren Platz', async () => {
  const page = (n: number) => T(70, 810, 'Handbuch Muster', 9) + T(480, 810, 'Stand 2026', 9) + lines(70, 760, LONG.map(s => s + ' ' + 'abcdef'[n])) + T(270, 30, `Seite ${n + 1} von 4`, 9)
  const r = await ok(pdf([0, 1, 2, 3].map(page)))
  assert.deepEqual(r.doc.doc.attrs.head, { l: 'Handbuch Muster', c: '', r: 'Stand 2026' })
  assert.deepEqual(r.doc.doc.attrs.foot, { l: '', c: 'Seite {page} von {pages}', r: '' })
  assert.equal(noteOf(r, 'header'), 8)
  assert.ok(!r.text.includes('Seite 2'))
})
test('große Überschriften mit laufender Nummer bleiben im Text', async () => {
  const r = await ok(pdf([1, 2, 3].map(n => T(70, 810, 'Musterbericht', 9) + T(70, 760, `Kapitel ${n}`, 20, 'F2') + lines(70, 730, LONG) + T(270, 30, `Seite ${n}`, 9))))
  assert.deepEqual(r.doc.doc.attrs.head, { l: 'Musterbericht', c: '', r: '' })
  assert.deepEqual(blocks(r).filter(b => /^h\d:/.test(b)), ['h1:Kapitel 1', 'h1:Kapitel 2', 'h1:Kapitel 3'])
})
test('wechselnde Beträge am Seitenrand sind keine Fußzeile', async () => {
  const r = await ok(pdf([120, 377, 991].map((v, i) => lines(70, 760, LONG) + T(70, 60, `Übertrag ${v} Euro ${i}`))))
  for (const v of [120, 377, 991]) assert.ok(r.text.includes(`Übertrag ${v} Euro`))
})
test('Absatz über den Seitenwechsel, Umbruch nur nach kurzer Seite', async () => {
  const fill = (n: number, from: number) => Array.from({ length: n }, (_, i) => `Zeile ${from + i} mit genug Text, damit sie bis an den rechten Rand der Seite reicht, immer`)
  const r = await ok(pdf([lines(70, 780, fill(52, 1), 11, 14), lines(70, 780, ['weiter geht der Satz von der vorigen Seite bis zu seinem Ende.'])]))
  assert.equal(blocks(r).length, 1); assert.match(blocks(r)[0], /immer weiter geht/)
  assert.deepEqual(blocks(await ok(pdf([lines(70, 780, LONG), T(70, 780, 'Neues Kapitel', 18, 'F2') + lines(70, 750, LONG)]))), [LONG.join(' '), '{page_break}', 'h1:Neues Kapitel', LONG.join(' ')])
})
test('fett, kursiv, unterstrichen, durchgestrichen, hoch- und tiefgestellt', async () => {
  // Breite von „Ein “ in Helvetica 11: 6,67 + 2,22 + 5,56 + 2,78 Tausendstel
  const c = T(70, 700, 'Ein ') + T(90, 700, 'fettes', 11, 'F2') + T(126, 700, 'und') + T(148, 700, 'kursives', 11, 'F3') + T(192, 700, 'Wort') + T(70, 660, 'Dies ist') + T(114, 660, 'wichtig') + L(114, 658.5, 148, 658.5) + T(152, 660, 'und') + T(174, 660, 'falsch') + L(174, 663.5, 203, 663.5) + T(70, 620, 'Fläche m') + T(114.8, 624.5, '2', 7) + T(122, 620, 'und H') + T(148.7, 617.5, '2', 7) + T(152.8, 620, 'O')
  assert.deepEqual(blocks(await ok(pdf([c]))), ['Ein <b>fettes</> und <i>kursives</> Wort', 'Dies ist <u>wichtig</> und <s>falsch</>', 'Fläche m<sup>2</> und H<sub>2</>O'])
})
test('Links: Adresse bleibt, Sprünge im Dokument werden gemeldet', async () => {
  const more = '/Annots[<</Type/Annot/Subtype/Link/Rect[115 695 160 712]/A<</S/URI/URI(https://example.org/x)>>>> <</Type/Annot/Subtype/Link/Rect[70 595 100 612]/Dest[100 0 R/Fit]>> <</Type/Annot/Subtype/Link/Rect[70 645 100 662]/A<</S/URI/URI(javascript:alert)>>>>]'
  const r = await ok(pdf([{ c: T(70, 700, 'Siehe hier') + T(122, 700, 'Beispiel') + T(70, 650, 'böse') + T(70, 600, 'intern'), more }]))
  assert.deepEqual(blocks(r), ['Siehe hier <a>Beispiel</>', 'böse', 'intern'])
  assert.equal(noteOf(r, 'innerLinks'), 1); assert.ok(!r.text.includes('javascript'))
})
test('Ausrichtung: Mitte, rechts, Blocksatz', async () => {
  const w = 'Diese Zeile im Blocksatz reicht genau bis zum Rand und', c = T(70, 780, 'Eine volle Zeile als Maß für die Breite des Textes auf dieser Seite, bis zum Rand hin.') + T(270, 740, 'In der Mitte') + T(470, 700, 'Ganz rechts')
  const wide = (y: number, s: string) => `BT /F1 11 Tf 1.62 Tw 1 0 0 1 70 ${y} Tm (${s}) Tj ET\n`
  const r = await ok(pdf([{ c, box: '/MediaBox[0 0 600 842]' }]))
  const al: unknown[] = []; r.doc.doc.forEach(n => { al.push(n.attrs.align) })
  assert.equal(al[0], null); assert.equal(al[1], 'center'); assert.equal(al[2], 'right')
  const j = await ok(pdf([[0, 1, 2, 3].map(i => wide(700 - i * 14, w)).join('') + T(70, 644, 'Ende.')])); assert.equal(j.doc.doc.firstChild!.attrs.align, 'justify')
})
test('Bilder als Ausschnitt an ihrer Stelle, gedrehte Seite und verschobener Ausschnitt', async () => {
  const rects: { x: number; y: number; w: number; h: number }[] = [], take: typeof crop = async (p, r, d) => { rects.push(r); return crop(p, r, d) }
  const c = lines(70, 780, LONG) + IM(100, 600, 200, 100) + T(70, 570, 'Text unter dem Bild, der eine Zeile lang ist.')
  const r = await ok(pdf([c]), { crop: take })
  assert.match(blocks(r)[1], /^\[img \d+\]$/); assert.equal(blocks(r).length, 3); assert.equal(Object.keys(r.doc.files).length, 1)
  await ok(pdf([{ c, box: '/MediaBox[0 0 700 900]/CropBox[50 100 645 842]/Rotate 90' }]), { crop: take })
  for (const x of rects) assert.deepEqual([x.x, x.y, x.w, x.h].map(Math.round), [100, 600, 200, 100])
  assert.equal(noteOf(await ok(pdf([c]), { images: false }), 'imagesOff'), 1)
  assert.equal(noteOf(await ok(pdf([c])), 'imageMissing'), 1)
  assert.equal(noteOf(await ok(pdf([c]), { crop: async () => { throw new Error('kaputt') } }), 'imageMissing'), 1)
})
test('Seite gedreht oder Text quer: gleiche Zeilen', async () => {
  // Drehung 90 Grad: Text läuft auf dem Blatt nach oben
  const c = LONG.map((s, i) => `BT /F1 11 Tf 0 1 -1 0 ${100 + i * 13.5} 60 Tm (${esc(s)}) Tj ET\n`).join('')
  for (const box of ['/Rotate 90', '']) { const r = await ok(pdf([{ c, box }])); assert.deepEqual(blocks(r), [LONG.join(' ')], box); assert.equal(r.doc.doc.attrs.page?.land, true) }
  const w = await ok(pdf([lines(70, 780, LONG) + 'BT /F2 60 Tf .7 .7 -.7 .7 150 300 Tm (ENTWURF) Tj ET\n']))
  assert.deepEqual(blocks(w), [LONG.join(' '), w.doc.doc.lastChild!.textContent && '<b>ENTWURF</>']); assert.equal(noteOf(w, 'rotated'), 1)
})
test('Scan: Texterkennung, sonst Bild der Seite; unsichtbarer Text darunter zählt', async () => {
  const scan = IM(0, 0, 595, 842), ocr: PdfToDocOptions['ocr'] = async () => ({ words: LONG.flatMap((s, l) => { let x = 70; return s.split(' ').map(t => { const w = t.length * 5.4, o = { x, y: 700 - l * 14, w, h: /[gpqyj]/.test(t) ? 10 : 8, t, line: l, par: 0, block: 0 }; x += w + 3; return o }) }) })
  const a = await convert(pdf([scan]), { ocr, crop }); assert.deepEqual(blocks(a), [LONG.join(' ')]); assert.equal(noteOf(a, 'ocr'), 1)
  // Leicht schief eingelegt: Eine kurze letzte Zeile und ein Einzug bleiben im Absatz
  for (const lean of [0, 0.025, -0.025, 0.05]) {
    const text = [LONG[0], LONG[1], LONG[0], LONG[1], 'kurz'], words = text.flatMap((s, l) => { let x = 70; return s.split(' ').map(t => { const w = t.length * 5.4, o = { x, y: 700 - l * 14 + Math.min(lean * x, lean * (x + w)), w, h: 8 + Math.abs(lean) * w, t, line: l, par: 0, block: 0 }; x += w + 3; return o }) })
    assert.deepEqual(blocks(await convert(pdf([scan]), { ocr: async () => ({ words }), crop })).filter(x => !x.startsWith('[img')), [text.join(' ')], `Neigung ${lean}`)
  }
  // Foto mit einem Schild: Das Bild bleibt neben den gelesenen Wörtern
  const f = await convert(pdf([scan]), { crop, ocr: async () => ({ words: [{ x: 200, y: 300, w: 60, h: 12, t: 'Rathaus', line: 0, par: 0, block: 0 }] }) }); assert.ok(blocks(f).includes('Rathaus')); assert.ok(blocks(f).some(x => x.includes('[img'))); assert.equal(noteOf(f, 'scanImage'), 0)
  const b = await convert(pdf([scan]), { crop, ocr: async () => null }); assert.deepEqual(blocks(b), ['[img 100]']); assert.equal(noteOf(b, 'scan'), 1)
  const c = await ok(pdf([scan + lines(70, 700, LONG).replace(/Tf/g, 'Tf 3 Tr')]), { crop }); assert.deepEqual(blocks(c), [LONG.join(' ')]); assert.equal(noteOf(c, 'scanImage'), 1)
})
test('doppelt gedruckter Text zählt einmal', async () => {
  const r = await convert(pdf([T(70, 700, 'Schatten hier') + T(70.4, 700, 'Schatten hier') + T(70, 650, 'll') + T(75, 650, 'll')]))
  assert.deepEqual(blocks(r), ['<b>Schatten hier</>', 'llll']); assert.equal(noteOf(r, 'doubled'), 1)
})
test('Formularwerte und Textanmerkungen stehen im Text, der Rest wird gemeldet', async () => {
  const more = '/Annots[<</Type/Annot/Subtype/Widget/FT/Tx/T(a)/V(Erika Muster)/Rect[130 696 300 712]>> <</Type/Annot/Subtype/FreeText/Contents(Randnotiz)/DA(/F1 10 Tf)/Rect[70 600 200 620]>> <</Type/Annot/Subtype/Text/Contents(Kommentar)/Rect[300 600 320 620]>>]'
  const r = await ok(pdf([{ c: T(70, 700, 'Name:'), more }]))
  assert.deepEqual(blocks(r), ['Name: Erika Muster', 'Randnotiz']); assert.equal(noteOf(r, 'forms'), 1); assert.equal(noteOf(r, 'annotations'), 2)
})
test('Zeichnung mit Beschriftung wird ein Bild, ohne Bilder bleibt die Beschriftung', async () => {
  let s = ''; for (let i = 0; i < 12; i++) s += `${100 + i * 15} 500 m ${110 + i * 15} 560 ${115 + i * 15} 590 ${112 + i * 15} 600 c S\n`
  const c = lines(70, 780, LONG) + s + T(150, 540, 'Achse')
  const r = await ok(pdf([c]), { crop }); assert.match(blocks(r)[1], /^\[img/); assert.equal(noteOf(r, 'labels'), 1); assert.ok(r.text.includes('"alt":"Achse"'))
  assert.deepEqual(blocks(await ok(pdf([c]), { images: false })), [LONG.join(' '), 'Achse'])
})
test('Struktur der Datei: Überschrift, Absatz, Liste, Tabelle', async () => {
  const mc = (tag: string, n: number, c: string) => `/${tag} <</MCID ${n}>> BDC\n${c}EMC\n`
  const c = mc('H2', 0, T(70, 760, 'Gleich große Überschrift')) + mc('P', 1, lines(70, 740, LONG)) + mc('Lbl', 2, T(80, 680, '•')) + mc('LBody', 3, T(96, 680, 'Punkt eins')) + mc('Lbl', 4, T(80, 666, '•')) + mc('LBody', 5, T(96, 666, 'Punkt zwei'))
    + [6, 7, 8, 9].map((n, i) => mc('TD', n, T(70 + (i % 2) * 40, 630 - (i >> 1) * 14, 'abcd'[i]))).join('') + '/Artifact BMC\n' + T(70, 30, 'Nur am Rand') + 'EMC\n'
  const el = (n: number, role: string, k: string) => `<</Type/StructElem/S/${role}/P 30 0 R/Pg 100 0 R/K ${k}>>`, extra: Record<number, Obj> = {
    30: '<</Type/StructTreeRoot/K 31 0 R/ParentTree 32 0 R/ParentTreeNextKey 1>>', 31: el(31, 'Document', '[33 0 R 34 0 R 35 0 R 42 0 R]'), 32: '<</Nums[0[33 0 R 34 0 R 38 0 R 39 0 R 40 0 R 41 0 R 45 0 R 46 0 R 47 0 R 48 0 R]]>>',
    33: el(33, 'H2', '0'), 34: el(34, 'P', '1'), 35: el(35, 'L', '[36 0 R 37 0 R]'), 36: el(36, 'LI', '[38 0 R 39 0 R]'), 37: el(37, 'LI', '[40 0 R 41 0 R]'), 38: el(38, 'Lbl', '2'), 39: el(39, 'LBody', '3'), 40: el(40, 'Lbl', '4'), 41: el(41, 'LBody', '5'),
    42: el(42, 'Table', '[43 0 R 44 0 R]'), 43: el(43, 'TR', '[45 0 R 46 0 R]'), 44: el(44, 'TR', '[47 0 R 48 0 R]'), 45: el(45, 'TH', '6'), 46: el(46, 'TH', '7'), 47: el(47, 'TD', '8'), 48: el(48, 'TD', '9'),
  }
  // Eltern richtig setzen
  const up: Record<number, number> = { 33: 31, 34: 31, 35: 31, 42: 31, 36: 35, 37: 35, 38: 36, 39: 36, 40: 37, 41: 37, 43: 42, 44: 42, 45: 43, 46: 43, 47: 44, 48: 44 }
  for (const [k, p] of Object.entries(up)) extra[+k] = (extra[+k] as string).replace('/P 30 0 R', `/P ${p} 0 R`)
  const r = await ok(pdf([{ c, more: '/StructParents 0' }], { cat: '/MarkInfo<</Marked true>>/StructTreeRoot 30 0 R', extra }))
  assert.deepEqual(blocks(r), ['h2:Gleich große Überschrift', LONG.join(' '), 'ul(Punkt eins | Punkt zwei)', 'table[!a ; !b / c ; d]', 'Nur am Rand'])
})
test('Text neben dem sichtbaren Ausschnitt kommt nicht mit (pdf.js liefert ihn nicht)', async () => {
  const r = await convert(pdf([{ c: T(100, 500, 'sichtbar') + T(100, 50, 'verborgen'), box: '/MediaBox[0 0 595 842]/CropBox[0 100 595 842]' }]))
  assert.deepEqual(blocks(r), ['sichtbar'])
})
test('viele Seiten und sehr volle Seiten bleiben in der Zeit', async () => {
  let s = ''; for (let i = 0; i < 20_000; i++) s += `${(i * 7) % 590} ${(i * 13) % 840} ${40 + i % 300} ${30 + i % 200} re f\n`
  for (let i = 0; i < 6000; i++) s += T((i * 11) % 580, 30 + (i * 17) % 780, '.', 6)
  let t = cpuMs(); await convert(pdf([s])); assert.ok(cpuMs(t) < 40_000, `volle Seite ${cpuMs(t)} ms`)
  t = cpuMs(); const r = await convert(pdf(Array.from({ length: 1000 }, (_, i) => T(70, 810, 'Kopf', 9) + lines(70, 760, LONG) + T(290, 30, String(i + 1), 9)))); assert.ok(cpuMs(t) < 90_000, `1000 Seiten ${cpuMs(t)} ms`)
  assert.equal(r.doc.doc.attrs.foot.c, '{page}')
})
test('Papier und Ränder', async () => {
  const r = await ok(pdf([{ c: lines(30, 380, ['Eine Zeile auf A5 quer, die über die ganze Breite des Blattes geht, bis zum rechten Rand.']), box: '/MediaBox[0 0 595 420]' }]))
  assert.equal(r.doc.doc.attrs.page.size, 'a5'); assert.equal(r.doc.doc.attrs.page.land, true); assert.equal(r.doc.doc.attrs.page.m[3], 11)
  assert.equal(noteOf(await ok(pdf([{ c: T(70, 700, 'Plakat'), box: '/MediaBox[0 0 2000 3000]' }])), 'pageSize'), 1)
})
test('Abbruch, Seitenauswahl, Fehler', async () => {
  const b = pdf(['eins', 'zwei', 'drei'].map(s => T(70, 700, s))), stop = new AbortController(), seen: number[] = []
  await assert.rejects(convert(b, { signal: stop.signal, onPage: n => { seen.push(n); if (n === 2) stop.abort() } }), { name: 'AbortError' }); assert.deepEqual(seen, [1, 2])
  assert.ok(blocks(await convert(b, { pages: [2, 0] })).join().match(/drei.*eins/))
  await assert.rejects(convert(b, { pages: [9] }), (e: PdfDocError) => e.code === 'empty')
  const big = pdf([lines(70, 780, LONG) + IM(100, 400, 200, 200)]), huge = new Uint8Array(17 * 1024 * 1024)
  await assert.rejects(convert(big, { crop: async () => ({ mime: 'image/png', data: huge, width: 1, height: 1 }) }), (e: PdfDocError) => e.code === 'images')
  assert.deepEqual(blocks(await convert(pdf(['']))), [''])
})

// Gleiche Kästen auf mehreren Seiten: Bilder unterscheiden sich im Objekt der Datei oder im Ausschnitt
const PIC = (n: number): Obj => ['/Type/XObject/Subtype/Image/Width 2/Height 2/ColorSpace/DeviceRGB/BitsPerComponent 8', String.fromCharCode(...Array.from({ length: 12 }, (_, i) => 65 + n + i))]
const own = (n: number) => `/Resources<</Font<</F1 3 0 R/F2 4 0 R>>/XObject<</Im ${n} 0 R>>>>`
const imgs = (r: Res) => blocks(r).join(' ').match(/\[img/g)?.length ?? 0
test('verschiedene Bilder an derselben Stelle bleiben alle, dasselbe Logo steht einmal', async () => {
  const c = (n: number) => T(70, 780, `Bild ${'abcd'[n]} der Reihe`) + IM(100, 400, 300, 200), seen: number[] = [], take: typeof crop = async (p, r, d) => { seen.push(p); return crop(p, r, d) }
  const extra = { 40: PIC(0), 41: PIC(1), 42: PIC(2), 43: PIC(3) }
  const diff = await ok(pdf([0, 1, 2, 3].map(n => ({ c: c(n), more: own(40 + n) })), { extra }), { crop: take })
  assert.equal(imgs(diff), 4); assert.equal(noteOf(diff, 'repeated'), 0); assert.deepEqual(seen, [0, 1, 2, 3])
  const same = await ok(pdf([0, 1, 2, 3].map(c)), { crop }); assert.equal(imgs(same), 1); assert.equal(noteOf(same, 'repeated'), 3)
  // Jede Seite hat ihre eigene Kopie desselben Bilds: Der Ausschnitt entscheidet
  const copy = await ok(pdf([0, 1, 2, 3].map(n => ({ c: c(n), more: own(40 + n) })), { extra: { 40: PIC(0), 41: PIC(0), 42: PIC(0), 43: PIC(0) } }), { crop: async (_, r, d) => crop(0, r, d) })
  assert.equal(imgs(copy), 1); assert.equal(noteOf(copy, 'repeated'), 3)
  // Ganze Seiten mit Stempel
  const scans = await ok(pdf([0, 1, 2, 3].map(n => ({ c: IM(0, 0, 595, 842) + T(300, 800, `Eingegangen am ${n + 11}. Mai 2026 Poststelle`), more: own(40 + n) })), { extra }), { crop }); assert.equal(imgs(scans), 4)
})
test('großes Bild unter einer Überschrift bleibt, ein Bild über seiner Textebene nicht', async () => {
  const title = 'Lageplan des Grundstücks an der Hauptstraße'
  const r = await ok(pdf([T(70, 800, title) + IM(20, 20, 555, 740)]), { crop })
  assert.equal(blocks(r)[0], title); assert.equal(imgs(r), 1); assert.equal(noteOf(r, 'scanImage'), 0)
  const c = await ok(pdf([lines(70, 700, LONG) + IM(0, 0, 595, 842)]), { crop }); assert.deepEqual(blocks(c), [LONG.join(' ')]); assert.equal(noteOf(c, 'scanImage'), 1)
})
const grid = (y: number, rows: string[][], f = 'F1') => { let s = ''; for (let i = 0; i <= rows.length; i++) s += L(70, y - i * 20, 470, y - i * 20); for (const x of [70, 270, 470]) s += L(x, y, x, y - rows.length * 20); rows.forEach((r, i) => r.forEach((t, k) => { s += T(76 + k * 200, y - 14 - i * 20, t, 10, i ? 'F1' : f) })); return s }
const wares = (n: number, m = 12) => Array.from({ length: m }, (_, i) => [`Ware ${'abc'[n]}${'klmnopqrstuvw'[i]}`, `${n * 100 + i * 7} Stück`])
test('Kopfzeile einer Tabelle, die sich auf jeder Seite wiederholt, bleibt in der Tabelle', async () => {
  const r = await ok(pdf([0, 1, 2].map(n => T(70, 815, 'Preisliste Muster', 8) + grid(790, [['Artikel', 'Menge'], ...wares(n)]) + T(290, 30, String(n + 1), 8))))
  assert.deepEqual(r.doc.doc.attrs.head, { l: 'Preisliste Muster', c: '', r: '' }); assert.equal(r.doc.doc.attrs.foot.c, '{page}')
  const t = blocks(r); assert.equal(t.length, 1); assert.match(t[0], /^table\[Artikel ; Menge \/ Ware ak/); assert.equal(t[0].match(/Artikel/g)!.length, 1); assert.ok(!/ {2};|\/ {2}/.test(t[0]))
  // Ohne Linien
  const loose = await ok(pdf([0, 1, 2].map(n => [['Artikel', 'Menge'], ...wares(n)].map(([a, b], i) => T(76, 780 - i * 20, a, 10) + T(276, 780 - i * 20, b, 10)).join(''))))
  assert.equal(loose.doc.doc.attrs.head ?? null, null); assert.ok(blocks(loose).filter(b => b !== '{page_break}').every(b => /^table\[Artikel ; Menge/.test(b)))
})
test('Kasten im Seitenkopf und Rahmen um die Seite sind weiter Kopfzeile', async () => {
  const box = (n: number) => `70 780 455 30 re S\n` + L(300, 780, 300, 810) + T(76, 791, 'Handbuch Muster', 9) + T(306, 791, `Seite ${n + 1}`, 9), body = (n: number) => lines(70, 740, LONG.map(s => `${s} ${'abc'[n]}`))
  const r = await ok(pdf([0, 1, 2].map(n => box(n) + body(n)))); assert.equal(r.doc.doc.attrs.head?.l, 'Handbuch Muster'); assert.match(JSON.stringify(r.doc.doc.attrs.head), /Seite \{page\}/)
  const f = await ok(pdf([0, 1, 2].map(n => '60 40 475 780 re S\n' + L(60, 780, 535, 780) + L(300, 780, 300, 820) + T(76, 795, 'Handbuch Muster', 9) + T(306, 795, `Seite ${n + 1}`, 9) + body(n)))); assert.equal(f.doc.doc.attrs.head?.l, 'Handbuch Muster')
})
test('Aufgabe 1, Anlage 2 in Textgröße bleiben Überschriften, Seitenzahlen nicht', async () => {
  const a = await ok(pdf([1, 2, 3].map(n => T(70, 790, `Aufgabe ${n}`, 11, 'F2') + lines(70, 760, LONG) + lines(70, 700, LONG))))
  assert.equal(a.doc.doc.attrs.head ?? null, null); assert.deepEqual(blocks(a).filter(b => /^h\d:/.test(b)), ['h1:Aufgabe 1', 'h1:Aufgabe 2', 'h1:Aufgabe 3'])
  const b = await ok(pdf([1, 2].map(n => T(70, 790, `Anlage ${n}`, 13, 'F2') + lines(70, 760, LONG)))); assert.equal(b.doc.doc.attrs.head ?? null, null); assert.ok(blocks(b).some(x => x.endsWith(':Anlage 2')))
  for (const [s, want] of [['Seite # von 3', 'Seite {page} von {pages}'], ['Bericht – #', 'Bericht – {page}'], ['Bericht #/3', 'Bericht {page}/{pages}']]) assert.equal((await ok(pdf([1, 2, 3].map(n => lines(70, 760, LONG) + T(270, 40, s.replace('#', String(n))))))).doc.doc.attrs.foot?.c, want)
  const e = await ok(pdf([1, 2, 3].map(n => T(70, 800, 'Jahresbericht') + T(500, 800, String(n)) + lines(70, 760, LONG.map(x => `${x} ${'abc'[n - 1]}`))))); assert.deepEqual(e.doc.doc.attrs.head, { l: 'Jahresbericht', c: '', r: '{page}' })
})
test('Scan mit Stempel: Texterkennung läuft, ohne sie steht ein Hinweis da', async () => {
  const stamp = 'Eingegangen am 12.03.2026 Poststelle', b = pdf([IM(0, 0, 595, 842) + T(300, 800, stamp, 9)])
  const word = (t: string, x: number, y: number, line: number) => ({ x, y, w: t.length * 5.4, h: 8, t, line, par: 0, block: line < 0 ? 1 : 0 })
  const text = (m: number) => Array.from({ length: m }, () => LONG).flat(), body = (m: number) => text(m).flatMap((s, l) => { let x = 70; return s.split(' ').map(t => { const o = word(t, x, 700 - l * 14, l); x += o.w + 3; return o }) }), seal = stamp.split(' ').map((t, i) => ({ ...word(t, 301 + stamp.split(' ').slice(0, i).join(' ').length * 4.4, 800, -1), w: t.length * 4.2 }))
  let ran = 0
  const r = await convert(b, { crop, ocr: async () => { ran++; return { words: [...seal, ...body(12)] } } })
  assert.equal(ran, 1); assert.equal(blocks(r)[0], stamp); assert.equal(blocks(r).slice(1).join(' '), text(12).join(' ')); assert.equal(imgs(r), 0); assert.equal(noteOf(r, 'ocr'), 1); assert.equal(noteOf(r, 'scanImage'), 1); assert.equal(noteOf(r, 'scanPart'), 0)
  // Wenig Text auf dem Blatt: Bild und Text stehen im Dokument
  const few = await convert(b, { crop, ocr: async () => ({ words: [...seal, ...body(1)] }) }); assert.equal(imgs(few), 1); assert.ok(blocks(few).includes(LONG.join(' '))); assert.equal(noteOf(few, 'ocr'), 1); assert.equal(noteOf(few, 'scanImage'), 0)
  // Foto mit Titel: Die Erkennung findet nur den Titel, das Bild bleibt
  for (const o of [{ crop }, { crop, ocr: async () => null }, { crop, ocr: async () => ({ words: seal }) }]) { const x = await convert(b, o); assert.equal(imgs(x), 1); assert.ok(blocks(x).includes(stamp)); assert.equal(noteOf(x, 'scanPart'), 1); assert.equal(noteOf(x, 'ocr'), 0) }
})
const round = (x: number, y: number, w: number, h: number, r: number) => { const k = r * 0.45; return `${x + r} ${y} m ${x + w - r} ${y} l ${x + w - k} ${y} ${x + w} ${y + k} ${x + w} ${y + r} c ${x + w} ${y + h - r} l ${x + w} ${y + h - k} ${x + w - k} ${y + h} ${x + w - r} ${y + h} c ${x + r} ${y + h} l ${x + k} ${y + h} ${x} ${y + h - k} ${x} ${y + h - r} c ${x} ${y + r} l ${x} ${y + k} ${x + k} ${y} ${x + r} ${y} c h\n` }
test('Text im Kasten mit runden Ecken bleibt Text', async () => {
  const text = ['Rechnung 4711', 'Kunde 12', 'Betrag 99 Euro'], inner = lines(90, 660, text)
  for (const box of [round(70, 610, 450, 90, 10) + 'S\n', '.9 .9 .9 rg\n' + round(70, 610, 450, 90, 10) + 'f\n0 g\n', round(70, 610, 450, 90, 10) + round(71, 611, 448, 88, 9) + 'f*\n']) {
    const r = await ok(pdf([lines(70, 780, LONG) + box + inner]), { crop }); assert.equal(imgs(r), 0); assert.equal(noteOf(r, 'labels'), 0); assert.ok(blocks(r).join(' ').includes(text.join('⏎')), blocks(r).join(' | '))
  }
})
test('gedrehter Text gleichen Wortlauts bleibt; nur an gleicher Stelle auf den meisten Seiten zählt er einmal', async () => {
  const up = (x: number, y: number, s: string) => `BT /F1 11 Tf 0 1 -1 0 ${x} ${y} Tm (${s}) Tj ET\n`, n = (r: Res, s: string) => r.text.split(s).length - 1
  const a = await ok(pdf([lines(70, 780, LONG) + up(100, 500, 'Januar') + up(200, 500, 'Januar') + up(300, 500, 'Februar')])); assert.equal(n(a, 'Januar'), 2); assert.equal(noteOf(a, 'repeatedText'), 0)
  assert.equal(n(await ok(pdf([lines(70, 780, LONG) + up(100, 500, 'Januar'), lines(70, 780, LONG) + up(240, 300, 'Januar')])), 'Januar'), 2)
  const w = await ok(pdf([0, 1, 2].map(() => lines(70, 700, LONG) + 'BT /F2 60 Tf .7 .7 -.7 .7 150 300 Tm (ENTWURF) Tj ET\n'))); assert.equal(n(w, 'ENTWURF'), 1); assert.equal(noteOf(w, 'repeatedText'), 2); assert.equal(noteOf(w, 'repeated'), 0)
})
test('Auswahlfeld: der angezeigte Text, nicht der gespeicherte Wert', async () => {
  const ch = (v: string, opt: string, y: number, ff = '') => `<</Type/Annot/Subtype/Widget/FT/Ch${ff}/T(a${y})/V ${v}/Opt[${opt}]/Rect[130 ${y - 4} 300 ${y + 12}]>>`
  const r = await convert(pdf([{ c: T(70, 700, 'Land:') + T(70, 650, 'Orte:'), more: `/Annots[${ch('(DE)', '[(DE)(Deutschland)] [(FR)(Frankreich)]', 700, '/Ff 131072')} ${ch('[(1)(3)]', '[(1)(Bonn)] [(2)(Köln)] [(3)(Mainz)]', 650)} ${ch('(frei)', '(eins) (zwei)', 600, '/Ff 393216')}]` }]))
  const s = blocks(r).join(' '); for (const w of ['Deutschland', 'Bonn', 'Mainz', 'frei']) assert.ok(s.includes(w), s); assert.ok(!/\bDE\b/.test(s))
})
test('Hochgestelltes bleibt auch in Dateien mit Kopfzeile in seiner Zeile', async () => {
  const r = await ok(pdf([0, 1, 2].map(n => T(70, 810, 'Handbuch', 9) + lines(70, 760, LONG) + T(70, 620, 'Fläche m') + T(114.8, 624.5, '2', 7) + T(122, 620, `und ${'abc'[n]}`))))
  assert.equal(r.doc.doc.attrs.head?.l, 'Handbuch'); assert.match(blocks(r)[1], /^Fläche m<sup>2<\/> und a$/)
})

test('Seitenkopf mit Seitenzahl dicht über einer Liste ohne Linien oder über zwei Spalten bleibt Kopfzeile', async () => {
  const list = (n: number, y: number, head: boolean) => [...(head ? [['Artikel', 'Menge']] : []), ...wares(n)].map(([a, b], i) => T(70, y - i * 18, a, 10) + T(470, y - i * 18, b, 10)).join(''), top = (l: string, r: string, x = 470) => T(70, 800, l, 10) + T(x, 800, r, 10)
  for (const gap of [18, 24, 28]) for (const head of [true, false]) {
    const r = await ok(pdf([0, 1, 2].map(n => top('Muster GmbH', `Seite ${n + 1}`) + list(n, 800 - gap, head)))), t = blocks(r).join(' ')
    assert.deepEqual(r.doc.doc.attrs.head, { l: 'Muster GmbH', c: '', r: 'Seite {page}' }, `${gap} ${head}`); assert.ok(!t.includes('Muster GmbH')); assert.equal(t.includes('Artikel ; Menge'), head)
  }
  // Ohne Seitenzahl: Nur die Zeile direkt über den Waren gehört zur Tabelle
  const fix = await ok(pdf([0, 1, 2].map(n => top('Muster GmbH', 'Preisliste') + list(n, 782, true)))); assert.deepEqual(fix.doc.doc.attrs.head, { l: 'Muster GmbH', c: '', r: 'Preisliste' }); assert.match(blocks(fix)[0], /^table\[Artikel ; Menge/)
  const ruled = await ok(pdf([0, 1, 2].map(n => T(76, 804, 'Muster GmbH', 10) + T(276, 804, `Seite ${n + 1}`, 10) + grid(790, [['Artikel', 'Menge'], ...wares(n)])))); assert.match(JSON.stringify(ruled.doc.doc.attrs.head), /Muster GmbH.*Seite \{page\}/); assert.match(blocks(ruled)[0], /^table\[Artikel ; Menge/)
  const col = (x: number, k: string) => Array.from({ length: 30 }, (_, i) => T(x, 782 - i * 13, `text der spalte ${k} läuft hier weiter ${'xyz'[i % 3]}`, 10)).join('')
  const two = await ok(pdf([0, 1, 2].map(n => top('Zeitschrift Muster', 'Band 7', 310) + col(70, 'abc'[n]) + col(310, 'def'[n])))); assert.equal(two.doc.doc.attrs.head?.l, 'Zeitschrift Muster'); assert.ok(!blocks(two).join(' ').includes('Zeitschrift'))
})
test('ein langes Bild über mehrere Seiten: Jeder Teil bleibt', async () => {
  const part = (n: number, step: number) => 'q 40 60 515 700 re W n\n' + IM(40, 760 - 3400 + n * step, 515, 3400) + 'Q\n' + T(40, 800, 'Bildschirmfoto der Webseite Muster', 9) + T(40, 30, `Seite ${n + 1} von 5`, 9)
  const r = await ok(pdf([0, 1, 2, 3, 4].map(n => part(n, 700))), { crop }); assert.equal(imgs(r), 5); assert.equal(noteOf(r, 'repeated'), 0)
  // Immer derselbe Teil: einmal
  const s = await ok(pdf([0, 1, 2, 3, 4].map(n => part(n, 0))), { crop }); assert.equal(imgs(s), 1); assert.equal(noteOf(s, 'repeated'), 4)
})
test('Lageplan unter einem Titel bleibt auch mit Texterkennung', async () => {
  const title = 'Lageplan des Grundstücks an der Hauptstraße', names = 'Hauptstrasse Nebenstrasse Flurstueck Garage Wohnhaus Garten Zufahrt Massstab'.split(' '), b = pdf([T(70, 800, title) + IM(20, 20, 555, 740)])
  const r = await convert(b, { crop, ocr: async () => ({ words: names.map((t, i) => ({ x: 60 + i * 50, y: 600 - i * 60, w: 50, h: 9, t, line: i, par: i, block: i })) }) })
  assert.equal(blocks(r)[0], title); assert.equal(imgs(r), 1); assert.equal(noteOf(r, 'scanImage'), 0); for (const n of names) assert.ok(r.text.includes(n))
})
test('Ablaufplan aus Kästen mit runden Ecken wird keine Tabelle, die fehlende Zeichnung wird gemeldet', async () => {
  const names = ['Antrag', 'Prüfung', 'Freigabe'], paint = [(b: string) => b + 'S\n', (b: string) => `.9 .9 .9 rg\n${b}B\n0 g\n`, (b: string) => `.9 .9 .9 rg\n${b}f\n0 g\n`]
  for (const f of paint) {
    const down = names.map((s, i) => f(round(200, 600 - i * 80, 120, 40, 8)) + T(230, 616 - i * 80, s) + (i < 2 ? L(260, 600 - i * 80, 260, 560 - i * 80) : '')).join(''), side = names.map((s, i) => f(round(70 + i * 160, 600, 120, 40, 8)) + T(90 + i * 160, 616, s) + (i < 2 ? L(190 + i * 160, 620, 230 + i * 160, 620) : '')).join('')
    for (const c of [down, side]) { const r = await ok(pdf([lines(70, 780, LONG) + c]), { crop }), t = blocks(r).join(' '); assert.ok(!t.includes('table['), t); for (const n of names) assert.ok(t.includes(n)); assert.equal(noteOf(r, 'drawings'), 1) }
  }
  // Tabelle in einem Rahmen mit runden Ecken bleibt eine Tabelle
  const t = await ok(pdf([lines(70, 780, LONG) + round(70, 640, 400, 60, 8) + 'S\n' + L(70, 680, 470, 680) + L(70, 660, 470, 660) + L(270, 640, 270, 700) + [['Ware', 'Preis'], ['A', '1'], ['B', '2']].map(([a, b], i) => T(76, 686 - i * 20, a, 10) + T(276, 686 - i * 20, b, 10)).join('')]), { crop })
  assert.equal(blocks(t)[1], 'table[Ware ; Preis / A ; 1 / B ; 2]'); assert.equal(noteOf(t, 'drawings'), 0)
})

// Echte Dateien nur auf Zuruf: PDF_LIST = Datei mit Pfaden. Ausgegeben werden nur Zahlen, Text nur als Muster.
const mask = (s: string) => s.replace(/\p{Lu}/gu, 'X').replace(/\p{Ll}/gu, 'x').replace(/\d/g, '9').replace(/^T:|^h9:/, m => m)
const REAL_LIST = process.env.PDF_LIST
if (REAL_LIST) test('echte PDFs', async () => {
  const files = readFileSync(REAL_LIST, 'utf8').split(/\r?\n/).filter(Boolean), from = +(process.env.FROM ?? 0), to = +(process.env.TO ?? files.length)
  let full = 0, exact = 0, bad = 0, n = 0
  for (let i = from; i < Math.min(to, files.length); i++) {
    const t0 = Date.now()
    let b: Uint8Array
    try { b = new Uint8Array(readFileSync(files[i])); const pdf = await open(b); await pdf.loadingTask.destroy() } catch { console.log(i, 'nicht lesbar'); continue }
    n++
    try {
      const r = await convert(b, process.env.CROP ? { crop } : {}), t1 = Date.now(), c = compare(await pdfWords(b), docWords(r.doc.doc, PAGES.get(b))), k: Record<string, number> = {}
      r.doc.doc.descendants(x => { if (x.isBlock) k[x.type.name] = (k[x.type.name] ?? 0) + 1 })
      const excuse = ['header', 'repeated', 'doubled'].some(x => noteOf(r, x))
      if (!c.missing.length) full++
      if (!c.missing.length && (c.lost <= c.total * 0.001 || excuse)) exact++
      console.log(i, `${t1 - t0}ms`, `fehlt ${c.missing.length}`, `Buchstaben ${c.lost}/${c.total}`, JSON.stringify(k), JSON.stringify(Object.fromEntries(r.notes.map(x => [x.k, x.n]))))
      if (process.env.SHOW) console.log(blocks(r).map(mask).join('\n'))
      if (process.env.MISS) console.log('MISS', c.missing.map(mask).join(' '), '||', c.fewer.map(mask).join(' '))
    } catch (e) { bad++; console.log(i, 'FEHLER', (e as Error).stack?.split('\n').slice(0, 4).join(' ')) }
  }
  console.log(`Dateien ${n}, alle Wörter ${full}, auch Anzahl ${exact}, Fehler ${bad}`)
})
// [/feature:pdfconvert]
