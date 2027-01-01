// E-Rechnung als Tabelle: Positionen mit nachrechenbaren Summen und Kontrolle gegen den Rechnungsbetrag. Rein, t kommt vom Aufrufer.
import { keyOf } from '../formula.ts'
import { type Cell, compute, type Link, type NumberFormat, type Sheet, type Style } from '../table.ts'
import { buildSheet, currencyOf, LOOK, tableOf, type SourceColumn, valueCell } from './build.ts'

export interface InvoiceLine { name: string; quantity: number | null; unit: string | null; price: number | null; total: number | null; taxRate: number | null }
export interface InvoiceData { number: string | null; currency: string | null; net: number | null; tax: number | null; gross: number | null; lines: InvoiceLine[] }

const cents = (x: number) => Math.round((x + Math.sign(x) * 1e-9) * 100)

/**
 * Menge mal Einzelpreis steht nur dann als Formel, wenn das Ergebnis die Summe der Rechnung trifft; mit Rabatt in der Position gilt der Wert der
 * Rechnung. Weicht die Summe der Positionen vom Netto ab (Rabatt oder Versand auf die ganze Rechnung), steht der Unterschied in einer eigenen Zeile.
 */
export function invoiceSheet(d: InvoiceData, t: (s: string) => string, unit: (code: string | null) => string, link: Link): Sheet {
  const currency = currencyOf(d.currency)
  const QTY = 1, RATE = 4, PRICE = 3, SUM = 5
  const direct = (l: InvoiceLine) => l.quantity != null && l.price != null && (l.total == null || cents(l.quantity * l.price) === cents(l.total))
  const cols: SourceColumn<InvoiceLine>[] = [
    { title: t('item|Position'), width: 300, value: l => l.name, link: true },
    { title: t('Menge'), kind: 'num', value: l => l.quantity },
    { title: t('Einheit'), width: 90, value: l => unit(l.unit), look: 'quiet' },
    { title: t('Einzelpreis'), kind: 'money', currency, value: l => l.price },
    { title: t('Steuersatz'), kind: 'pct', width: 100, value: l => l.taxRate },
    { title: t('Summe'), kind: 'money', currency, width: 130, value: l => l.total, formula: (l, at) => direct(l) ? `ROUND(${at(QTY)}*${at(PRICE)},2)` : null },
  ]
  const sheet = buildSheet({ name: d.number ? `${t('Rechnung')} ${d.number}` : t('Rechnung'), cols, rows: d.lines, link: () => link })
  const cells = sheet.cells, nf: NumberFormat = { k: 'cur', cur: currency }
  const lineSum = (l: InvoiceLine) => direct(l) ? cents(l.quantity! * l.price!) : cents(l.total ?? 0)
  const positions = d.lines.reduce((a, l) => a + lineSum(l), 0)
  const rates = new Set(d.lines.map(l => l.taxRate)), rate = rates.size === 1 ? [...rates][0] : null
  let row = d.lines.length + 1
  const put = (label: string, cell: Cell, style: Style = {}) => {
    cells[keyOf(row, 0)] = { v: label, ...(Object.keys(style).length ? { s: style } : {}) }
    for (let c = 1; c < SUM; c++) if (style.bt || style.bg) cells[keyOf(row, c)] = { s: style }
    cells[keyOf(row, SUM)] = { ...cell, s: { nf, ...style } }
    return keyOf(row++, SUM)
  }
  const extra = d.net == null ? 0 : cents(d.net) - positions
  if (extra) {
    if (rate != null) cells[keyOf(row, RATE)] = valueCell('pct', rate)!
    put(t('Zu- und Abschläge'), { v: extra / 100 })
  }
  const last = row, range = (c: number) => `${keyOf(1, c)}:${keyOf(last - 1, c)}`
  const net = put(t('Netto'), { f: `SUM(${range(SUM)})` }, { b: true, bt: 1 })
  // Je Steuersatz gerundet, wie die Rechnung selbst rechnet. Ohne Satz an jeder Zeile gilt die Steuer aus der Rechnung
  const known = d.lines.length > 0 && [...rates].every(r => r != null) && (!extra || rate != null)
  const vat = put(t('Umsatzsteuer'), known
    ? { f: rates.size === 1 ? `ROUND(${net}*${keyOf(1, RATE)},2)` : [...rates].map(r => { const x = valueCell('pct', r)!.v; return `ROUND(SUMIF(${range(RATE)},${x},${range(SUM)})*${x},2)` }).join('+') }
    : { v: d.tax ?? 0 })
  const gross = put(t('Brutto'), { f: `${net}+${vat}` }, LOOK.total)
  if (d.gross != null) {
    row++
    const stated = put(t('Betrag laut Rechnung'), { v: d.gross, l: link })
    const at = row, off = put(t('Abweichung'), { f: `ROUND(${gross}-${stated},2)` })
    if (compute(tableOf(sheet))[sheet.id].get(off) !== 0) { row = at; put(t('Abweichung'), cells[off], LOOK.alert) }
  }
  return sheet
}
