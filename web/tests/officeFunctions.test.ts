import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { dateSerial, evaluate, fromLocal, FUNCTIONS, isError, type Lang, parse, parseKey, type Source, toLocal, type Value } from '../src/office/formula.ts'
import { COMMON, FUNCTION_HELP, TOPICS } from '../src/office/functionHelp.ts'
import { formatCode, parseText } from '../src/office/textFormat.ts'

// Erwartete Werte: Excel (Beispiele der Microsoft-Hilfe bzw. bekannte Ergebnisse)
const run = (f: string, cells: Record<string, Value> = {}, more: Partial<Source> = {}): Value | string => {
  const at = new Map(Object.entries(cells).map(([k, v]) => { const p = parseKey(k); return [p.row + ',' + p.col, v] as const }))
  const v = evaluate(parse(f).node, {
    now: () => new Date(2026, 11, 15, 12), lastRow: () => Math.max(0, ...Object.keys(cells).map(k => parseKey(k).row)),
    range: (_, r1, c1, r2, c2) => Array.from({ length: r2 - r1 + 1 }, (_, r) => Array.from({ length: c2 - c1 + 1 }, (_, c) => at.get((r1 + r) + ',' + (c1 + c)) ?? null)), ...more,
  })
  return isError(v) ? v.err : v
}
const near = (f: string, x: number, d = 0.005) => { const v = run(f); assert.ok(typeof v === 'number' && Math.abs(v - x) < d, `${f}: ${String(v)} statt ${x}`) }
const eq = (f: string, x: Value, cells?: Record<string, Value>) => assert.deepEqual(run(f, cells), x, f)

describe('Tabelle: Datum und Uhrzeit', () => {
  it('Kalenderwochen', () => {
    eq('ISOWEEKNUM(DATE(2012,3,9))', 10); eq('ISOWEEKNUM(DATE(2021,1,3))', 53); eq('ISOWEEKNUM(DATE(2024,12,30))', 1); eq('ISOWEEKNUM(DATE(2026,12,31))', 53); eq('ISOWEEKNUM(DATE(2023,1,1))', 52)
    eq('WEEKNUM(DATE(2012,3,9))', 10); eq('WEEKNUM(DATE(2012,3,9),2)', 11); eq('WEEKNUM(DATE(2021,1,3),21)', 53); eq('WEEKNUM(DATE(2023,1,1))', 1); eq('WEEKNUM(DATE(2023,1,2),2)', 2)
    eq('WEEKNUM(DATE(2012,3,9),16)', 10); eq('WEEKNUM(1,5)', '#NUM!'); eq('ISOWEEKNUM("abc")', '#VALUE!'); eq('ISOWEEKNUM(-1)', '#NUM!')
  })
  it('Arbeitstage', () => {
    const free = { A1: dateSerial(2012, 11, 22), A2: dateSerial(2012, 12, 4), A3: dateSerial(2013, 1, 21) }
    eq('NETWORKDAYS(DATE(2012,10,1),DATE(2013,3,1))', 110); eq('NETWORKDAYS(DATE(2012,10,1),DATE(2013,3,1),A1)', 109, free); eq('NETWORKDAYS(DATE(2012,10,1),DATE(2013,3,1),A1:A3)', 107, free)
    eq('NETWORKDAYS(DATE(2013,3,1),DATE(2012,10,1))', -110); eq('NETWORKDAYS(DATE(2026,12,19),DATE(2026,12,20))', 0)
    const off = { A1: dateSerial(2008, 11, 26), A2: dateSerial(2008, 12, 4), A3: dateSerial(2009, 1, 21) }
    eq('WORKDAY(DATE(2008,10,1),151)', dateSerial(2009, 4, 30)); eq('WORKDAY(DATE(2008,10,1),151,A1:A3)', dateSerial(2009, 5, 5), off)
    eq('WORKDAY(DATE(2026,12,14),-1)', dateSerial(2026, 12, 11)); eq('WORKDAY(DATE(2026,12,19),0)', dateSerial(2026, 12, 19)); eq('WORKDAY(5,-100)', '#NUM!')
  })
  it('DATEDIF', () => {
    const d = (u: string, a = '2001,6,1', b = '2002,8,15') => run(`DATEDIF(DATE(${a}),DATE(${b}),"${u}")`)
    assert.deepEqual(['y', 'm', 'd', 'ym', 'md', 'yd', 'Y'].map(u => d(u)), [1, 14, 440, 2, 14, 75, 1])
    assert.equal(d('m', '2024,1,31', '2024,3,1'), 1); assert.equal(d('y', '2000,12,16', '2026,12,15'), 25); assert.equal(d('yd', '2000,12,16', '2026,12,15'), 364)
    assert.equal(d('d', '2002,8,15', '2001,6,1'), '#NUM!'); assert.equal(d('x'), '#NUM!')
  })
  it('Uhrzeit', () => {
    eq('TIME(12,0,0)', 0.5); near('TIME(16,48,10)', 0.7001157, 1e-7); near('TIME(27,0,0)', 0.125, 1e-12); eq('TIME(0,-1,0)', '#NUM!')
    eq('HOUR(0.75)', 18); eq('HOUR("14:30")', 14); eq('MINUTE("12:45 PM")', 45); eq('HOUR("12:05 AM")', 0); eq('SECOND("16:48:18")', 18); eq('HOUR("15.12.2026 07:45")', 7)
    eq('MINUTE(TIME(9,59,59))', 59); eq('HOUR(TIME(10,0,0))', 10); eq('HOUR(-1)', '#NUM!')
  })
})

describe('Tabelle: Text', () => {
  it('Suchen und Ersetzen', () => {
    eq('FIND("M","Miriam McGovern")', 1); eq('FIND("m","Miriam McGovern")', 6); eq('FIND("M","Miriam McGovern",3)', 8); eq('FIND("x","abc")', '#VALUE!'); eq('FIND("a","abc",0)', '#VALUE!'); eq('FIND("","abc")', 1)
    eq('SEARCH("e","Statements",6)', 7); eq('SEARCH("RAND","Gewinnrand")', 7); eq('SEARCH("w?n","Gewinn")', 3); eq('SEARCH("g*r","Gewinnrand")', 1); eq('SEARCH("~?","Wie? So")', 4); eq('SEARCH("(a+b)","x (a+b)")', 3); eq('SEARCH("z","abc")', '#VALUE!')
    eq('SUBSTITUTE("Sales Data","Sales","Cost")', 'Cost Data'); eq('SUBSTITUTE("Quarter 1, 2011","1","2",3)', 'Quarter 1, 2012'); eq('SUBSTITUTE("a.b.c",".","")', 'abc'); eq('SUBSTITUTE("aaa","a","b",4)', 'aaa'); eq('SUBSTITUTE("aaa","a","b",0)', '#VALUE!')
    eq('REPLACE("abcdefghijk",6,5,"*")', 'abcde*k'); eq('REPLACE(2009,3,2,"10")', '2010'); eq('REPLACE("abc",10,1,"d")', 'abcd'); eq('REPLACE("abc",0,1,"d")', '#VALUE!')
  })
  it('WERT', () => {
    eq('VALUE("1.234,56 €")', 1234.56); eq('VALUE("1,234.56")', 1234.56); eq('VALUE("1.234")', 1234); eq('VALUE("12,5 %")', 0.125); eq('VALUE("-7")', -7); eq('VALUE("12:00")', 0.5); eq('VALUE("15.12.2026")', dateSerial(2026, 12, 15))
    eq('VALUE("abc")', '#VALUE!'); eq('VALUE("")', '#VALUE!'); eq('VALUE("31.02.2026")', '#VALUE!'); eq('VALUE("1.23.4")', '#VALUE!'); eq('VALUE(5)', 5); eq('VALUE("1,5E3")', 1500)
    assert.equal(run('VALUE("1.234")', {}, { lang: 'en' }), 1.234); assert.equal(run('VALUE("1,234")', {}, { lang: 'en' }), 1234); assert.equal(parseText('03/04/2026', 'en'), dateSerial(2026, 4, 3)); assert.equal(parseText('03/04/2026', 'de'), dateSerial(2026, 4, 3))
  })
  it('TEXT: Zahlen', () => {
    const all: [number, string, string][] = [
      [1234.567, '#.##0,00', '1.234,57'], [1234.567, '#,##0.00', '1,234.57'], [1234567, '#.##0', '1.234.567'], [1234567, '#,##0', '1,234,567'], [1234.567, '#.##0,00 €', '1.234,57 €'], [1234.567, '$#,##0.00', '$1,234.57'],
      [0.285, '0,0%', '28,5%'], [0.285, '0.0%', '28.5%'], [0.285, '0 %', '29 %'], [1234, '0000000', '0001234'], [5, '00', '05'], [0.5, '#.00', '.50'], [0.5, '0,##', '0,5'], [5, '0.000', '5.000'], [5, '0,000', '5,000'], [5, '#.##0', '5'], [0, '#.##0', '0'], [0, '#', ''],
      [-1234.5, '#.##0,00', '-1.234,50'], [-3, '0,00;(0,00)', '(3,00)'], [0, '0;-0;"keine"', 'keine'], [3, '0 "Stück"', '3 Stück'], [1.005, '0,00', '1,01'], [4930123456, '000-0000000', '493-0123456'], [12.3, '0,0 [$€-407]', '12,3 €'], [999.995, '#.##0,00', '1.000,00'],
      [1.5, 'Standard', '1,5'], [1.5, 'General', '1.5'], [5, '0.', '5.'],
    ]
    for (const [v, code, want] of all.slice(0, -1)) assert.equal(formatCode(v, code), want, `${v} ${code}`)
    assert.equal(formatCode(1.5, '# ?/?'), null); assert.equal(formatCode(1.5, '0,00E+00'), null); eq('TEXT(1.5,"# ?/?")', '#VALUE!')
    eq('TEXT("abc","0,00")', 'abc'); eq('TEXT("12,5","0,00")', '12,50'); eq('TEXT(A1,"0")', '0'); eq('"Summe: "&TEXT(4760,"#.##0,00 €")', 'Summe: 4.760,00 €'); eq('TEXT("x","0;0;0;""Name: ""@")', 'Name: x')
  })
  it('TEXT: Datum und Uhrzeit in der Sprache des Codes', () => {
    const d = dateSerial(2026, 3, 4) + (14 * 3600 + 5 * 60 + 9) / 86400
    const all: [string, string][] = [
      ['TT.MM.JJJJ', '04.03.2026'], ['dd.mm.yyyy', '04.03.2026'], ['T.M.JJ', '4.3.26'], ['mm/dd/yyyy', '03/04/2026'], ['TTTT, T. MMMM JJJJ', 'Mittwoch, 4. März 2026'], ['dddd, mmmm d, yyyy', 'Wednesday, March 4, 2026'],
      ['TTT, TT. MMM', 'Mi, 04. Mrz'], ['ddd d mmm', 'Wed 4 Mar'], ['JJJJ-MM-TT', '2026-03-04'], ['hh:mm', '14:05'], ['h:mm:ss AM/PM', '2:05:09 PM'], ['TT.MM.JJJJ hh:mm', '04.03.2026 14:05'], ['mm:ss', '05:09'], ['MMMM', 'März'], ['JJJJ', '2026'],
    ]
    for (const [code, want] of all) assert.equal(formatCode(d, code), want, code)
    assert.equal(formatCode(d, 'MMMM', 'en'), 'March'); assert.equal(formatCode(1.5, '[h]:mm'), '36:00'); assert.equal(formatCode(-1, 'TT.MM.JJJJ'), null); eq('TEXT(-1,"dd.mm.yyyy")', '#VALUE!'); eq('TEXT("15.12.2026","TTTT")', 'Dienstag')
  })
})

describe('Tabelle: Logik, Auswerten, Nachschlagen', () => {
  const list = { A1: 'Miete', A2: 'Strom', A3: 'Miete', A4: 'Wasser', B1: 850, B2: 72, B3: 900, B4: 30, C1: 1, C2: 1, C3: 2, C4: 2 }
  it('WENNS, ERSTERWERT, WENNNV', () => {
    eq('IFS(A1>89,"A",A1>79,"B",TRUE,"F")', 'B', { A1: 85 }); eq('IFS(FALSE,1)', '#N/A'); eq('IFS(TRUE,1,1/0,2)', 1)
    eq('SWITCH(2,1,"Sonntag",2,"Montag","?")', 'Montag'); eq('SWITCH(9,1,"Sonntag",2,"Montag","?")', '?'); eq('SWITCH(9,1,"a")', '#N/A'); eq('SWITCH("X","x",1)', 1)
    const nr = { A1: 'Nr', A2: 7, A3: '007', A4: '4006381333931000', A5: '4006381333931001' }
    eq('XLOOKUP("007",A1:A5,A1:A5)', '007', nr); eq('MATCH("007",A1:A5,0)', 3, nr); eq('MATCH(7,A1:A5,0)', 2, nr); eq('MATCH("7",A1:A5,0)', '#N/A', nr); eq('MATCH("n*",A1:A5,0)', 1, nr)
    eq('COUNTIF(A1:A5,"007")', 2, nr); eq('COUNTIF(A1:A5,7)', 2, nr); eq('COUNTIF(A1:A5,"<>7")', 3, nr); eq('COUNTIF(A1:A5,"4006381333931001")', 1, nr)
    eq('IFNA(VLOOKUP("Gas",A1:B4,2,FALSE),"fehlt")', 'fehlt', list); eq('IFNA(1/0,"fehlt")', '#DIV/0!'); eq('IFNA(5,0)', 5)
  })
  it('MAXWENNS, MINWENNS, MITTELWERTWENNS', () => {
    eq('MAXIFS(B1:B4,A1:A4,"Miete")', 900, list); eq('MINIFS(B1:B4,C1:C4,2,B1:B4,">30")', 900, list); eq('MAXIFS(B1:B4,A1:A4,"Gas")', 0, list); eq('MAXIFS(B1:B4,A1:A3,"Gas")', '#VALUE!', list)
    eq('AVERAGEIFS(B1:B4,A1:A4,"Miete",C1:C4,">0")', 875, list); eq('AVERAGEIFS(B1:B4,A1:A4,"Gas")', '#DIV/0!', list)
  })
  it('TEILERGEBNIS', () => {
    const c = { A1: 120, A2: 10, A3: 150, A4: 23 }
    eq('SUBTOTAL(9,A1:A4)', 303, c); eq('SUBTOTAL(1,A1:A4)', 75.75, c); eq('SUBTOTAL(109,A1:A2,A4)', 153, c); eq('SUBTOTAL(2,A1:A9)', 4, c); eq('SUBTOTAL(4,A1:A4)', 150, c); eq('SUBTOTAL(5,A1:A4)', 10, c); eq('SUBTOTAL(12,A1)', '#VALUE!', c); eq('SUBTOTAL(9,5)', '#VALUE!')
    assert.equal(run('SUBTOTAL(9,A1:A4)', c, { skip: (_, r) => r === 2 }), 153); assert.equal(run('SUBTOTAL(109,A1:A4)', c, { skip: (_, r, __, hidden) => hidden && r === 0 }), 183)
  })
  it('WVERWEIS, ZEILE, SPALTE', () => {
    const m = { A1: 'Achsen', B1: 'Lager', C1: 'Schrauben', A2: 4, B2: 4, C2: 9, A3: 5, B3: 7, C3: 10 }
    eq('HLOOKUP("Achsen",A1:C3,2,TRUE)', 4, m); eq('HLOOKUP("Lager",A1:C3,3,FALSE)', 7, m); eq('HLOOKUP("B",A1:C3,3,TRUE)', 5, m); eq('HLOOKUP("Gas",A1:C3,2,FALSE)', '#N/A', m); eq('HLOOKUP("Lager",A1:C3,4,FALSE)', '#REF!', m); eq('HLOOKUP("Lager",A1:C3,0)', '#VALUE!', m)
    eq('ROW(C10)', 10); eq('COLUMN(D10)', 4); eq('ROW(B2:B9)', 2); eq('COLUMN(B:C)', 2); eq('ROW(5)', '#VALUE!')
    assert.equal(run('ROW()', {}, { own: { row: 6, col: 2 } }), 7); assert.equal(run('COLUMN()', {}, { own: { row: 6, col: 2 } }), 3)
    assert.equal(parse('ROW(A1)+A2').refs.length, 1); assert.equal(parse('SUM(A1)').refs.length, 1)
  })
})

describe('Tabelle: Rechnen und Finanzen', () => {
  it('STABW, OBERGRENZE, UNTERGRENZE', () => {
    near('STDEV(1345,1301,1368,1322,1310,1370,1318,1350,1303,1299)', 27.46391572, 1e-7); eq('STDEV(5)', '#DIV/0!')
    const up: [string, Value][] = [['2.5,1', 3], ['-2.5,-2', -4], ['-2.5,2', -2], ['1.5,0.1', 1.5], ['0.234,0.01', 0.24], ['2.5,0', 0], ['2.5,-1', '#NUM!']]
    for (const [x, want] of up) eq(`CEILING(${x})`, want)
    const down: [string, Value][] = [['3.7,2', 2], ['-2.5,-2', -2], ['2.5,-2', '#NUM!'], ['1.58,0.1', 1.5], ['0.234,0.01', 0.23], ['-2.5,2', -4], ['2.5,0', '#DIV/0!']]
    for (const [x, want] of down) eq(`FLOOR(${x})`, want)
  })
  it('ZW, BW, ZINS, ZZR', () => {
    near('FV(0.06/12,10,-200,-500,1)', 2581.40); near('FV(0.12/12,12,-1000)', 12682.50); near('FV(0.11/12,35,-2000,,1)', 82846.25); eq('FV(0,10,-200,-500)', 2500)
    near('PV(0.08/12,12*20,500)', -59777.15); eq('PV(0,10,-100)', 1000)
    near('NPER(0.12/12,-100,-1000,10000,1)', 59.6738657, 1e-6); near('NPER(0.12/12,-100,-1000,10000)', 60.0821229, 1e-6); near('NPER(0.12/12,-100,-1000)', -9.57859404, 1e-6); eq('NPER(0,-100,1000)', 10); eq('NPER(0.1,-50,1000)', '#NUM!')
    near('RATE(4*12,-200,8000)', 0.0077014725, 1e-9); near('RATE(4*12,-200,8000)*12', 0.0924, 5e-5); near('RATE(10,-100,1000)', 0, 1e-9); near('PV(RATE(360,-1000,200000),360,-1000)', 200000, 1e-4); eq('RATE(12,100,1000)', '#NUM!')
    near('FV(RATE(60,-350,18000),60,-350,18000)', 0, 1e-4)
  })
})

describe('Tabelle: Namen und Erklärungen', () => {
  it('jede Funktion ist erklärt, in beiden Sprachen', () => {
    const names = FUNCTIONS('en')
    assert.equal(new Set(names).size, names.length); assert.deepEqual(Object.keys(FUNCTION_HELP).sort(), names)
    for (const [n, h] of Object.entries(FUNCTION_HELP)) {
      assert.ok(TOPICS[h.topic], n); assert.equal(h.args.de.length, h.args.en.length, n)
      for (const l of ['de', 'en'] as Lang[]) assert.match(h.text[l], /^[A-Z].*\.$/, n)
    }
    for (const n of COMMON) assert.ok(FUNCTION_HELP[n], n)
  })
  it('jede Funktion rechnet und ihr Name lässt sich hin und zurück übersetzen', () => {
    const de = FUNCTIONS('de')
    assert.equal(new Set(de).size, de.length)
    for (const n of FUNCTIONS('en')) { assert.notEqual(run(`${n}()`), '#NAME?', n); assert.equal(fromLocal(toLocal(`${n}(A1,2)`, 'de'), 'de'), `${n}(A1,2)`) }
    assert.equal(fromLocal('WENNS(A1>1,5;TEXT(A1;"TT.MM.JJJJ");WAHR;KALENDERWOCHE(B1;21))', 'de'), 'IFS(A1>1.5,TEXT(A1,"TT.MM.JJJJ"),TRUE,WEEKNUM(B1,21))')
    assert.equal(toLocal('NETWORKDAYS(A1,B1)', 'de'), 'NETTOARBEITSTAGE(A1;B1)')
  })
})
