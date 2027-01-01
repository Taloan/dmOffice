// Vorlage „Angebot“: Positionen mit eigener Kalkulation in internen Spalten, Rabatt, Mehrwertsteuer und Endbetrag, der auch im Text steht.
import type { Lang } from '../formula.ts'
import { keysOf } from '../grid.ts'
import type { Cell, Style } from '../table.ts'
import { calcId, type CalcAttrs } from './calc.ts'
import { writeDoc } from './format.ts'
import { schema } from './schema.ts'

/** day: Datum nach der Einstellung des Benutzers. Sie kennt nur Schreibweisen mit Punkten und die nach ISO; ein englisches Angebot nennt den Monat deshalb mit Namen. */
export function offerText(t: (text: string, params?: Record<string, string | number>) => string, lang: Lang, day: (d: Date) => string): string {
  const id = calcId(), eur: Style = { nf: { k: 'cur', cur: 'EUR' } }, pct = (d = 0): Style => ({ nf: { k: 'pct', d } }), grey = '#605e5c'
  const head: Style = { b: true, bg: '#dce9f9', c: '#0b3a75' }, cells: Record<string, Cell> = {}
  const put = (key: string, x: Cell['v'] | { f: string }, s?: Style) => { cells[key] = { ...(typeof x === 'object' ? x : { v: x }), ...(s ? { s } : {}) } }
  ;[t('doc|Pos.'), t('doc|Leistung'), t('doc|Einkauf'), t('doc|Aufschlag'), t('doc|Menge'), t('doc|Einheit'), t('doc|Einzelpreis'), t('doc|Summe')].forEach((x, i) => put('ABCDEFGH'[i] + '1', x, { ...head, ...(i > 1 && i !== 5 ? { al: 'right' } : {}) }))
  const rows: [string, number, number, number, string][] = [
    [t('doc|Bücherregal aus Eiche, geölt, 220 × 180 cm'), 640, 0.35, 1, t('doc|Stück')], [t('doc|Einlegeboden, höhenverstellbar'), 28, 0.4, 6, t('doc|Stück')],
    [t('doc|Montage vor Ort'), 42, 0.5, 5, t('doc|Std.')], [t('doc|Lieferung'), 45, 0.2, 1, t('doc|pauschal')],
  ]
  rows.forEach(([name, cost, plus, n, unit], i) => {
    const r = i + 2
    put('A' + r, i + 1, { al: 'left' }); put('B' + r, name); put('C' + r, cost, eur); put('D' + r, plus, pct()); put('E' + r, n); put('F' + r, unit)
    put('G' + r, { f: `ROUND(C${r}*(1+D${r}),2)` }, eur); put('H' + r, { f: `ROUND(E${r}*G${r},2)` }, eur)
  })
  const top: Style = { bt: 1 }, all = 'ABCDEFGH'
  for (const c of all) cells[c + '6'] = { s: top }
  put('B6', t('doc|Zwischensumme'), top); put('C6', { f: 'SUMPRODUCT(C2:C5,E2:E5)' }, { ...eur, ...top }); put('H6', { f: 'SUM(H2:H5)' }, { ...eur, ...top })
  put('B7', t('doc|Rabatt')); put('G7', 0.03, pct()); put('H7', { f: '-ROUND(H6*G7,2)' }, eur)
  put('B8', t('doc|Nettobetrag')); put('C8', t('doc|Marge'), { al: 'right' }); put('D8', { f: '(H8-C6)/H8' }, pct(1)); put('H8', { f: 'H6+H7' }, eur)
  put('B9', t('doc|Mehrwertsteuer')); put('G9', lang === 'de' ? 0.19 : 0.2, pct()); put('H9', { f: 'ROUND(H8*G9,2)' }, eur)
  for (const c of all) cells[c + '10'] = { s: { b: true, bg: '#dce9f9', bt: 1 } }
  put('B10', t('doc|Gesamtbetrag'), cells.B10.s); put('H10', { f: 'H8+H9' }, { ...cells.H10.s, ...eur })
  // Etwas kleiner als der Text, damit alle Spalten samt Kalkulation nebeneinander passen
  for (const k of keysOf({ r1: 0, c1: 0, r2: 9, c2: 7 })) cells[k] = { ...cells[k], s: { ...cells[k]?.s, fs: 10 } }
  const attrs: CalcAttrs = {
    id, rows: 10, cols: 8, priv: [2, 3], lines: 'rows',
    table: { format: 'dmtable', version: 1, lang, sheets: [{ id: calcId(), name: t('doc|Tabelle'), cells, cols: { 0: 42, 1: 116, 2: 78, 3: 80, 4: 56, 5: 66, 6: 88, 7: 80 } }] },
  }
  const N = schema.nodes, M = schema.marks, p = (...c: Parameters<typeof schema.node>[2][]) => N.paragraph.create(null, c.flat() as never), tx = (s: string) => schema.text(s), br = () => N.br.create()
  const value = (cell: string, strong = false) => N.value.create({ table: id, cell }, null, strong ? [M.bold.create()] : [])
  const written = (d: Date) => lang === 'en' ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : day(d)
  const today = new Date(), until = new Date(today.getTime() + 30 * 86400000)
  /** Text mit {Platzhaltern} für Wertfelder */
  const mixed = (text: string, fields: Record<string, ReturnType<typeof value>>) => p(...text.split(/(\{\w+\})/).filter(Boolean).map(x => fields[x.slice(1, -1)] ?? tx(x)))
  return writeDoc({ files: {}, doc: schema.node('doc', null, [
    N.paragraph.create(null, schema.text(t('doc|Tischlerei Muster · Werkstraße 12 · 12345 Musterstadt'), [M.size.create({ pt: 9 }), M.color.create({ hex: grey })])), p(),
    p(tx(t('doc|Anna Beispiel')), br(), tx(t('doc|Gartenweg 5')), br(), tx(t('doc|12345 Musterstadt'))), p(),
    N.title.create(null, tx(t('doc|Angebot'))),
    N.paragraph.create(null, schema.text(t('doc|Nummer {n} · {date}', { n: `${today.getFullYear()}-001`, date: written(today) }), [M.color.create({ hex: grey })])),
    p(tx(t('doc|Guten Tag,'))), p(tx(t('doc|vielen Dank für die Anfrage. Für die gewünschten Arbeiten gilt folgendes Angebot:'))),
    N.calc.create(attrs),
    mixed(t('doc|Der Gesamtbetrag beträgt {total}. Darin sind {tax} Mehrwertsteuer enthalten.', { total: '{total}', tax: '{tax}' }), { total: value('H10', true), tax: value('H9') }),
    p(tx(t('doc|Das Angebot gilt bis zum {date}. Die Rechnung ist 14 Tage nach Erhalt ohne Abzug zu zahlen.', { date: written(until) }))),
    p(tx(t('doc|Mit freundlichen Grüßen'))), p(tx(t('doc|Tischlerei Muster'))),
  ]) })
}
