// Querverbindungen der Tabelle: Aufbau aus Zeilen, E-Rechnung mit Kontrolle, Anhängen an eine Sammeltabelle, Verweise.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dateSerial } from '../src/office/formula.ts'
import { appendRow, buildSheet, LOOK, type CollectRow, type CollectTitles, fileName, sheetName, tableOf, textCell, valueCell } from '../src/office/sources/build.ts'
import { invoiceSheet, type InvoiceData } from '../src/office/sources/invoice.ts'
import { eventId, fixedLink, foreign, linkHash } from '../src/office/sources/link.ts'
import { askedKeys, changed, check, factsOf, type Found, headingOf, inBatches, linkable, liveCells, liveKey, pickFact, rowLinks, setOps, stillLinked, unchecked } from '../src/office/sources/live.ts'
import { apply, compute, type Link, readTable, type Table, writeTable } from '../src/office/table.ts'

const value = (t: Table, key: string) => { const c = compute(t); return c[t.sheets[0].id].get(key) }
const link: Link = { k: 'dms', id: '7', user: 'u1', mode: 'fixed' }

test('Text bleibt Text, auch wenn er wie Formel, Zahl oder Datum aussieht', () => {
  for (const x of ['=1+1', '+49 30 1234', '-5', '@SUM(A1)', '12,50', '12.50', '2026-01-02', '01.02.2026', "'a", 'WAHR', 'true', ' =HYPERLINK("x")']) {
    const c = textCell(x)
    assert.equal(c.v, x); assert.equal(c.f, undefined); assert.equal(c.s?.nf?.k, 'text', x)
  }
  assert.deepEqual(textCell('Stadtwerke'), { v: 'Stadtwerke' })
})

test('Werte: Cent, Datum, Prozent, leer', () => {
  assert.equal(valueCell('cents', 1999)!.v, 19.99)
  assert.equal(valueCell('cents', 0)!.v, 0)
  assert.equal(valueCell('date', '2026-03-31')!.v, dateSerial(2026, 3, 31))
  assert.equal(valueCell('pct', 19)!.v, 0.19)
  assert.equal(valueCell('pct', 7.7)!.v, 0.077)
  assert.equal(valueCell('cents', null), null); assert.equal(valueCell('text', ''), null); assert.equal(valueCell('num', NaN), null)
})

test('Blatt: Verweise, Summenzeile, Lesen nach dem Schreiben', () => {
  const s = buildSheet({ name: 'A/B:[1]', total: 'Summe', rows: [{ n: '=x', c: 1050 }, { n: 'b', c: null }, { n: 'c', c: 250 }], link: () => link,
    cols: [{ title: 'Name', value: r => r.n, link: true }, { title: 'Betrag', kind: 'cents', value: r => r.c, sum: true }] })
  assert.equal(s.name, 'A B 1')
  const t = readTable(writeTable(tableOf(s)), 'x')
  assert.equal(value(t, 'B5'), 13); assert.equal(t.sheets[0].cells.A5.v, 'Summe')
  assert.deepEqual(t.sheets[0].cells.A2.l, link); assert.equal(t.sheets[0].cells.B2.l, undefined)
  // Aussehen: Kopf, Streifen auch über leeren Zellen, Summenzeile
  const c = t.sheets[0].cells
  assert.equal(c.A1.s?.bg, LOOK.head.bg); assert.equal(c.A2.s?.bg, undefined); assert.deepEqual(c.B3, { s: LOOK.band }); assert.equal(c.A3.s?.bg, LOOK.band.bg); assert.equal(c.B5.s?.bt, 2)
  assert.equal(value(t, 'A2'), '=x')
})

const inv = (o: Partial<InvoiceData>): InvoiceData => ({ number: 'R-1', currency: 'EUR', net: 100, tax: 19, gross: 119, lines: [{ name: 'Beratung', quantity: 2, unit: 'HUR', price: 50, total: 100, taxRate: 19 }], ...o })
const sheetOf = (d: InvoiceData) => tableOf(invoiceSheet(d, s => s, u => u ?? '', link))
const row = (t: Table, label: string) => { const e = Object.entries(t.sheets[0].cells).find(([, c]) => c.v === label); assert.ok(e, label); return 'F' + e[0].slice(1) }

test('E-Rechnung: Summen als Formel, Abweichung null', () => {
  const t = sheetOf(inv({}))
  assert.equal(t.sheets[0].cells.F2.f, 'ROUND(B2*D2,2)')
  assert.equal(value(t, row(t, 'Netto')), 100); assert.equal(value(t, row(t, 'Umsatzsteuer')), 19); assert.equal(value(t, row(t, 'Brutto')), 119)
  assert.equal(value(t, row(t, 'Abweichung')), 0); assert.equal(t.sheets[0].cells[row(t, 'Abweichung')].s?.bg, undefined)
})
test('E-Rechnung: mehrere Steuersätze, Rabatt in der Position', () => {
  const t = sheetOf(inv({ net: 110, tax: 17.8, gross: 127.8, lines: [
    { name: 'a', quantity: 3, unit: null, price: 30, total: 85, taxRate: 19 }, { name: 'b', quantity: 1, unit: null, price: 25, total: 25, taxRate: 7 }] }))
  assert.equal(t.sheets[0].cells.F2.v, 85); assert.equal(t.sheets[0].cells.F2.f, undefined)
  assert.equal(value(t, row(t, 'Umsatzsteuer')), 17.9); assert.equal(value(t, row(t, 'Abweichung')), 0.1)
  assert.equal(t.sheets[0].cells[row(t, 'Abweichung')].s?.bg, LOOK.alert.bg)
})
test('E-Rechnung: Abschlag auf die ganze Rechnung, fehlende Sätze', () => {
  const a = sheetOf(inv({ net: 90, tax: 17.1, gross: 107.1 }))
  assert.equal(value(a, row(a, 'Zu- und Abschläge')), -10); assert.equal(value(a, row(a, 'Abweichung')), 0)
  const b = sheetOf(inv({ lines: [{ name: 'x', quantity: null, unit: null, price: null, total: 100, taxRate: null }] }))
  assert.equal(value(b, row(b, 'Umsatzsteuer')), 19); assert.equal(value(b, row(b, 'Abweichung')), 0)
  const c = sheetOf(inv({ currency: 'kaputt' })); assert.equal((c.sheets[0].cells.F2.s!.nf as { cur: string }).cur, 'EUR')
})

const titles: CollectTitles = { date: ['Datum', 'Date'], partner: ['Korrespondent'], title: ['Titel'], value: ['Betrag', 'Amount'] }
const collect = (n: number): CollectRow => ({ date: valueCell('date', '2026-01-02'), partner: valueCell('text', 'Stadtwerke'), title: { v: 'Rechnung', l: link }, value: { v: n, l: link } })
const empty = (): Table => ({ format: 'dmtable', version: 1, sheets: [{ id: 's', name: 'x', cells: {} }] })
test('Sammeltabelle: leer, weitere Zeilen, andere Reihenfolge', () => {
  const a = appendRow(empty(), collect(5), titles); assert.equal(a.key, 'D2'); assert.equal(a.table.sheets[0].cells.D1.v, 'Betrag')
  assert.equal(appendRow(a.table, collect(7), titles).key, 'D3')
  const t = empty(); t.sheets[0].cells = { A1: { v: 'Meine Liste' }, A3: { v: 'Amount' }, B3: { v: 'Titel' }, A4: { v: 1 } }
  const b = appendRow(t, collect(9), titles); assert.equal(b.key, 'A5'); assert.equal(b.table.sheets[0].cells.B5.v, 'Rechnung'); assert.equal(b.table.sheets[0].cells.C5, undefined)
})
test('Sammeltabelle: Summenzeile rutscht und schließt die neue Zeile ein', () => {
  const t = appendRow(empty(), collect(5), titles).table
  t.sheets[0].cells.D3 = { f: 'SUM(D2:D2)', s: { b: true } }; t.sheets[0].cells.F1 = { f: 'D3*2' }
  const r = appendRow(t, collect(7), titles)
  assert.equal(r.key, 'D3'); assert.equal(r.table.sheets[0].cells.D4.f, 'SUM(D2:D3)'); assert.equal(r.table.sheets[0].cells.D4.s?.b, true)
  assert.equal(value(r.table, 'D4'), 12); assert.equal(value(r.table, 'F1'), 24)
  assert.equal(t.sheets[0].cells.D3.f, 'SUM(D2:D2)')
})

test('Verweise: nur bekannte Arten und Kennungen ergeben eine Adresse', () => {
  assert.equal(linkHash({ k: 'dms', id: '12' }), '#/dms/doc/12'); assert.equal(linkHash({ k: 'dms-vault', id: '12' }), '#/dms/doc/12/tresor')
  assert.equal(linkHash({ k: 'inventory', id: '1/2' }), '#/household/inventory/1/2'); assert.equal(linkHash({ k: 'finance', id: 'own/income/2026/4' }), '#/finance/income/2026/4')
  assert.equal(linkHash({ k: 'plugin:verein', id: 'member/4' }), '#/verein/member/4'); assert.equal(linkHash({ k: 'plugin:verein', id: 'kasse/2026/4' }), '#/verein/kasse/2026/4')
  assert.equal(linkHash({ k: 'inventory', id: '1/2/3/price' }), '#/household/inventory/1/2')
  assert.equal(linkHash({ k: 'event', id: eventId('a b/c.ics', '2026-12-16') }), '#/calendar/event/a%20b%2Fc.ics/2026-12-16')
  assert.equal(linkHash({ k: 'task', id: 'x.ics' }), '#/tasks/open/x.ics'); assert.equal(linkHash({ k: 'contact', id: '-3/x.vcf' }), '#/contacts/open/-3/x.vcf')
  for (const l of [{ k: 'event', id: 'x/../y' }, { k: 'event', id: 'x' }, { k: 'task', id: '..' }, { k: 'task', id: 'a b' }, { k: 'task', id: '%' }, { k: 'contact', id: 'x/y' }, { k: 'inventory', id: '1/2/3/note' }]) assert.equal(linkHash(l), null, JSON.stringify(l))
  for (const l of [{ k: 'dms', id: '../admin' }, { k: 'dms', id: '1/2' }, { k: 'inventory', id: '1' }, { k: 'plugin:../x', id: '1' }, { k: 'plugin:verein', id: 'a/../b' }, { k: 'finance', id: 'x/income/2026/4' }, { k: 'javascript:', id: '1' }, { k: '__proto__', id: '1' }])
    assert.equal(linkHash(l), null, JSON.stringify(l))
  assert.equal(foreign(fixedLink('dms', 1, 'x', 'u1'), 'u2'), true); assert.equal(foreign(fixedLink('inventory', '1/1'), 'u2'), false)
})
test('Namen', () => { assert.equal(fileName(' a/b: "c".. '), 'a b c'); assert.equal(sheetName('x'.repeat(40)).length, 31); assert.equal(sheetName('/'), '1') })

// Aktueller Wert: die Abfrage ist nachgestellt; Fehler tragen den Status wie ApiError
const deny = (status: number) => { throw Object.assign(new Error(String(status)), { status }) }
const calls: string[] = []
const get = async <T>(url: string): Promise<T> => {
  calls.push(url)
  const x: Record<string, unknown> = {
    '/api/dms/docs/7': { id: 7, amount: 9500 }, '/api/dms/docs/8': { id: 8, amount: null }, '/api/dms/docs/9': { id: 9, amount: 1, trashed: true },
    '/api/household/1/recurring': [{ id: 4, kind: 'expense', amount: 4999 }, { id: 5, kind: 'income', amount: 1000 }],
    '/api/household/1/inventory': { items: [{ units: [{ id: 3, price: 50000, value: 30000 }, { id: 6, price: null, value: null }] }] },
    '/api/household/1/inventory/items/2': { units: [{ id: 3, serial: 'S1', price: 50000, value: 30000 }, { id: 6, serial: '', price: 50000, value: null }] },
  }
  if (url === '/api/dms/docs/10') deny(404)
  if (url === '/api/household/2/recurring') deny(403)
  if (url.includes('area=tresor')) deny(423)
  if (!(url in x)) deny(500)
  return x[url] as T
}
const live = (k: string, id: string, user?: string): Link => ({ k, id, mode: 'live', ...(user ? { user } : {}) })
test('Aktueller Wert: prüfen je Quelle, ein Abruf je Haushalt, Zustände', async () => {
  calls.length = 0
  const r = await check([live('dms', '7', 'u1'), live('dms', '8', 'u1'), live('dms', '9', 'u1'), live('dms', '10', 'u1'), live('dms', '7', 'u2'), live('dms', '7'), live('dms', '11', 'u1'), live('dms-vault', '7', 'u1'),
    live('recurring', '1/4'), live('recurring', '1/5'), live('recurring', '1/99'), live('recurring', '2/1'), live('inventory', '1/2/3/price'), live('inventory', '1/2/3/value'), live('inventory', '1/2/6/price'), live('inventory', '1/2'), live('household', '1/1'), live('dms', '../x', 'u1')], 'u1', get)
  const at = (k: string, id: string, user = '') => r.get(`${k}|${id}|${user}`)
  assert.deepEqual(at('dms', '7', 'u1'), { state: 'ok', value: 95 })
  for (const [k, s] of [['dms|8|u1', 'empty'], ['dms|9|u1', 'gone'], ['dms|10|u1', 'gone'], ['dms|7|u2', 'foreign'], ['dms|7|', 'foreign'], ['dms|11|u1', 'error'], ['dms-vault|7|u1', 'locked'], ['recurring|1/99|', 'gone'], ['recurring|2/1|', 'gone'], ['inventory|1/2/6/price|', 'empty'], ['inventory|1/2|', 'unknown'], ['household|1/1|', 'unknown'], ['dms|../x|u1', 'unknown']])
    assert.equal(r.get(k)?.state, s, k)
  assert.deepEqual(at('recurring', '1/4'), { state: 'ok', value: -49.99 }); assert.deepEqual(at('recurring', '1/5'), { state: 'ok', value: 10 })
  assert.deepEqual(at('inventory', '1/2/3/price'), { state: 'ok', value: 500 }); assert.deepEqual(at('inventory', '1/2/3/value'), { state: 'ok', value: 300 })
  assert.equal(calls.filter(c => c === '/api/household/1/recurring').length, 1); assert.equal(calls.filter(c => c === '/api/household/1/inventory').length, 1)
  assert.ok(!calls.some(c => c.includes('..')))
})
test('Aktueller Wert: viele Dokumente über die Liste, fehlende einzeln', async () => {
  const seen: string[] = []
  const many = async <T>(url: string): Promise<T> => {
    seen.push(url)
    const m = /offset=(\d+)&limit=500/.exec(url)
    if (m) return { items: Array.from({ length: Math.min(500, 700 - +m[1]) }, (_, i) => ({ id: +m[1] + i + 1, amount: 100 })), total: 700 } as T
    return deny(404) as T
  }
  const r = await check([...Array.from({ length: 100 }, (_, i) => live('dms', String(601 + i), 'u1')), live('dms', '9999', 'u1')], 'u1', many)
  assert.equal(seen.length, 3); assert.deepEqual(r.get('dms|700|u1'), { state: 'ok', value: 1 }); assert.equal(r.get('dms|9999|u1')?.state, 'gone')
})
test('Aktueller Wert: passenden Wert finden, sonst nachfragen', async () => {
  const names = { amount: ['Betrag'], price: ['Kaufpreis', 'Purchase price'], value: ['Aktueller Wert'] }
  const one = await factsOf({ k: 'inventory', id: '1/2/3', mode: 'fixed' }, 'u1', get), all = await factsOf({ k: 'inventory', id: '1/2', mode: 'fixed' }, 'u1', get)
  assert.deepEqual(one.map(f => [f.id, f.value, f.hint]), [['1/2/3/price', 500, undefined], ['1/2/3/value', 300, undefined]]); assert.equal(all.length, 3); assert.equal(all[2].hint, '2')
  assert.equal(pickFact(one, 1, 'purchase price', names)?.name, 'price'); assert.equal(pickFact(one, 300, '', names)?.name, 'value')
  assert.equal(pickFact(one, 7, 'Menge', names), null); assert.equal(pickFact(all, 500, 'Kaufpreis', names), null)
  assert.deepEqual(await factsOf({ k: 'dms', id: '7', mode: 'fixed', user: 'u2' }, 'u1', get), []); assert.deepEqual(await factsOf({ k: 'household', id: '1/1', mode: 'fixed' }, 'u1', get), [])
  await assert.rejects(factsOf({ k: 'dms', id: '10', mode: 'fixed', user: 'u1' }, 'u1', get))
})
test('Aktueller Wert: Zellen, Zeile, Überschrift, Schritte', () => {
  const t = empty()
  t.sheets[0].cells = { A1: { v: 'Titel' }, B1: { v: 'Betrag' }, A2: { v: 'x', l: link }, B2: { v: 80, s: { b: true } }, C2: { f: 'B2*2' }, D2: { v: 46000, s: { nf: { k: 'date' } } }, B3: { v: 1 } }
  const c = t.sheets[0].cells
  assert.equal(headingOf(c, 'B3'), 'Betrag'); assert.equal(headingOf(c, 'Z3'), ''); assert.deepEqual(rowLinks(c, 'B2'), [link]); assert.deepEqual(rowLinks(c, 'B3'), [])
  assert.deepEqual([c.B2, c.C2, c.D2, c.A2, undefined].map(linkable), [true, false, false, false, true])
  const l = live('dms', '7', 'u1')
  // Verknüpfen lässt den Wert stehen
  let n = setOps([{ sheet: 's', key: 'B2', link: l }]).reduce(apply, t)
  assert.equal(n.sheets[0].cells.B2.v, 80); assert.deepEqual(liveCells(n).map(x => [x.key, liveKey(x.link)]), [['B2', 'dms|7|u1']])
  assert.equal(changed(n.sheets[0].cells.B2, { state: 'ok', value: 95 }), true); assert.equal(changed(n.sheets[0].cells.B2, { state: 'ok', value: 80 }), false); assert.equal(changed(n.sheets[0].cells.B2, { state: 'gone' }), false); assert.equal(changed(n.sheets[0].cells.B2, undefined), false)
  // Übernehmen ändert den Wert, Aussehen und Verknüpfung bleiben
  n = setOps([{ sheet: 's', key: 'B2', value: 95, link: l }]).reduce(apply, n)
  assert.deepEqual(n.sheets[0].cells.B2, { v: 95, s: { b: true }, l })
})
test('Abrufe mit begrenzter Zahl, Reihenfolge bleibt', async () => {
  let now = 0, most = 0
  const r = await inBatches([5, 1, 3, 2], 2, async x => { most = Math.max(most, ++now); await new Promise(f => setTimeout(f, x)); now--; return x * 2 })
  assert.deepEqual(r, [10, 2, 6, 4]); assert.equal(most, 2); assert.deepEqual(await inBatches([], 2, async x => x), [])
})
test('Aktueller Wert bei gemeinsamem Bearbeiten: ein neuerer Wert eines anderen wird neu geprüft', () => {
  const l = { ...live('dms', '7', 'u1'), at: '2026-01-01' }, asked = new Set<string>(), found = new Map<string, Found>(), t = empty()
  t.sheets[0].cells = { B2: { v: 80, l } }
  assert.deepEqual(unchecked(liveCells(t), asked, found), [l])
  askedKeys(l).forEach(k => asked.add(k)); found.set(liveKey(l), { state: 'ok', value: 95 })
  assert.deepEqual(unchecked(liveCells(t), asked, found), [])
  const taken = (value: number) => unchecked(liveCells(setOps([{ sheet: 's', key: 'B2', value, link: { ...l, at: '2026-01-02' } }]).reduce(apply, t)), asked, found)
  // Derselbe Wert: nichts zu tun. Ein anderer Wert: das eigene Ergebnis ist überholt.
  assert.deepEqual(taken(95), []); assert.equal(taken(110).length, 1)
})
test('Aktueller Wert: nach verschobenen Zeilen gehört die Zelle nicht mehr zum Original', () => {
  const t = empty(); t.sheets[0].cells = { A2: { v: 'x', l: link } }
  assert.equal(stillLinked(t.sheets[0].cells, 'B2', link), true)
  const n = apply(t, { t: 'ins', s: 's', axis: 'row', at: 0, n: 1 })
  assert.equal(stillLinked(n.sheets[0].cells, 'B2', link), false); assert.equal(stillLinked(n.sheets[0].cells, 'B3', link), true)
})
