// [feature:cellformat]
// Formatcodes zerlegen und anzeigen (office/numberCode.ts). Erwartete Texte wie in Excel, Deutsch und Englisch.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeColor, codeInfo, foreignNames, isCode, literal, plainFormat, runCode, stepCode } from '../src/office/numberCode.ts'
import type { Lang } from '../src/office/formula.ts'
import { editText, type NumberFormat, readInput, show } from '../src/office/table.ts'
import { formatCode } from '../src/office/textFormat.ts'
import { readCode, writeFormat } from '../src/office/xlsx/format.ts'

const shows = (lang: Lang, list: [number | string, string, string][]) => { for (const [v, code, want] of list) assert.equal(runCode(v, code, lang).t, want, `${lang}: ${v} mit ${code}`) }
const DAY = 46371 // 15.12.2026, Dienstag

test('Zahlen: Platzhalter, Tausender, Skalieren, Prozent', () => {
  shows('de', [
    [1234.5, '0', '1235'], [1234.5, '0.00', '1234,50'], [1234567.891, '#,##0.00', '1.234.567,89'], [0.5, '#.##', ',5'], [0, '#', ''], [0, '#,##0', '0'], [12, '0000', '0012'], [5, '00000', '00005'],
    [1.5, '0.0##', '1,5'], [1.25, '0.0##', '1,25'], [2, '0.##', '2,'], [1.5, '0.0?', '1,5 '], [1234567, '#,##0,', '1.235'], [1234567, '0.0,,', '1,2'], [0.1234, '0.0%', '12,3%'], [0.5, '0%', '50%'], [-3, '0', '-3'], [-0.4, '0', '0'], [1234, '0,000', '1.234'], [5, '0,000', '0.005'],
    [1e20, '0', '100000000000000000000'], [0.000001234, '0.0000000', '0,0000012'], [1234.5, 'General', '1234,5'], [12, 'General" Stk"', '12 Stk'], [3.7, '0.00" kg"', '3,70 kg'], [3, '0\\ \\m', '3 m'], [301234567, '000-000-000', '301-234-567'], [1.005, '0.00', '1,01'], [999.999, '#,##0.00', '1.000,00'],
  ])
  shows('en', [[1234567.891, '#,##0.00', '1,234,567.89'], [1234.5, '0.00', '1234.50'], [0.1234, '0.0%', '12.3%'], [12, '$#,##0.00', '$12.00'], [12.5, '[$€-407]#,##0.00', '€12.50']])
})
test('Abschnitte, Farben und Bedingungen', () => {
  const red = '#,##0.00;[Red]-#,##0.00'
  assert.deepEqual(runCode(-1234.5, red, 'de'), { t: '-1.234,50', c: '#FF0000' }); assert.deepEqual(runCode(1234.5, red, 'de'), { t: '1.234,50' })
  shows('de', [[-5, '0;(0)', '(5)'], [0, '0;-0;"null"', 'null'], [0, '0;-0;', ''], [0, '0;-0;;@', ''], ['abc', '0;-0;;"»"@"«"', '»abc«'], ['abc', '0.00', 'abc'], ['abc', '@" x"', 'abc x'],
    [150, '[>=100]"viel";[<10]"wenig";0', 'viel'], [5, '[>=100]"viel";[<10]"wenig";0', 'wenig'], [50, '[>=100]"viel";[<10]"wenig";0', '50'], [-7, '[<100]0;0.0', '-7'], [1.5, '[=1.5]"eins";0', 'eins'], [-3, '0;;', ''], [50, '[>100]0;[>200]0', '####']])
  assert.equal(codeColor(150, '[Blue][>=100]0;[Color 3]0'), '#0000FF'); assert.equal(codeColor(5, '[Blue][>=100]0;[Color 3]0'), '#FF0000')
  assert.equal(codeColor('x', '0;0;0;[Green]@'), '#00FF00'); assert.equal(codeColor(null, '[Red]0'), undefined); assert.equal(codeColor(true, '[Red]0'), undefined); assert.equal(codeColor({ err: '#N/A' } as never, '[Red]0'), undefined)
})
test('Brüche', () => shows('de', [
  [1.5, '# ?/?', '1 1/2'], [0.333333333, '# ?/?', '1/3'.padStart(4)], [3.14159265, '# ??/??', '3  1/7 '], [2.675, '# ??/100', '2 68/100'], [0.1, '# ?/?', '0    '], [0.94, '# ?/?', '1    '], [0.47, '# ?/?', ' 1/2'], [7.7, '# ?/?', '7 5/7'], [0.47, '# ??/??', '  8/17'], [1234.567, '# ???/???', '1234  55/97 '], [2, '# ?/?', '2    '], [0, '# ?/?', '0    '], [1.75, '# ?/4', '1 3/4'], [0.5, '?/?', '1/2'], [2.5, '?/?', '5/2'], [-1.25, '# ?/8', '-1 2/8'], [0.99, '# ?/2', '1    '], [5.35, '# ??/100', '5 35/100'],
]))
test('Wissenschaftlich', () => {
  shows('de', [[12345, '0.00E+00', '1,23E+04'], [0.00012, '0.0E+00', '1,2E-04'], [12345, '0.00E-00', '1,23E04'], [12345, '##0.0E+0', '12,3E+3'], [0, '0.00E+00', '0,00E+00'], [-12345, '0.00E+00', '-1,23E+04'], [9.999, '0.0E+00', '1,0E+01'], [1e300, '0E+00', '1E+300'], [5e-310, '0E+00', '5E-310']])
  shows('en', [[12345, '0.00E+00', '1.23E+04']])
})
test('Datum und Uhrzeit; m als Minute nach Stunden und vor Sekunden', () => {
  shows('de', [
    [DAY, 'dd/mm/yyyy', '15.12.2026'], [DAY, 'dd\\.mm\\.yyyy', '15.12.2026'], [DAY, 'yyyy-mm-dd', '2026-12-15'], [DAY, 'd\\. mmmm yyyy', '15. Dezember 2026'], [DAY, 'ddd, dd/mm/yy', 'Di, 15.12.26'], [DAY, 'dddd', 'Dienstag'], [DAY, 'mmmmm', 'D'],
    [DAY + 0.75, 'dd/mm/yyyy hh:mm', '15.12.2026 18:00'], [0.604166666666667, 'hh:mm', '14:30'], [0.604166666666667, 'h:mm AM/PM', '2:30 PM'], [0, 'h:mm A/P', '12:00 A'], [1.5, '[h]:mm', '36:00'], [1.5, 'h:mm', '12:00'], [0.0621, 'mm:ss', '29:25'], [0.0621, '[mm]:ss', '89:25'], [1 / 86400, '[ss]', '01'],
    [0.5 + 12.34 / 86400, 'mm:ss.00', '00:12,34'], [0.99999999, 'hh:mm:ss', '00:00:00'], [DAY + 0.99999999, 'dd/mm/yyyy hh:mm', '16.12.2026 00:00'], [-1, 'dd/mm/yyyy', '####'], [3e6, 'yyyy', '####'], [DAY, '[$-407]mmmm', 'Dezember'], [DAY, '[$-409]mmmm', 'December'], [DAY, '[$-F800]dddd, mmmm dd, yyyy', 'Dienstag, 15. Dezember 2026'],
    [DAY, 'd-mmm-yy', '15. Dez 26'], [DAY + 0.5, 'm/d/yy h:mm', '15.12.2026 12:00'], [59, 'dd/mm/yyyy', '28.02.1900'], [DAY, 'mm" Monat"', '12 Monat'], [DAY + 0.5, 'hh"h"mm', '12h00'],
  ])
  shows('en', [[DAY, 'dd/mm/yyyy', '15/12/2026'], [DAY, 'd mmmm yyyy', '15 December 2026'], [DAY, 'ddd', 'Tue'], [DAY, '[$-407]dddd', 'Dienstag'], [0.5 + 12.34 / 86400, 'mm:ss.00', '00:12.34'], [DAY, 'd-mmm-yy', '15-Dec-26']])
})
test('Art eines Codes', () => {
  const k = (c: string) => { const i = codeInfo(c)!; return [i.k, i.day, i.clock].join() }
  assert.deepEqual(['0.00', 'dd/mm/yyyy', 'hh:mm', 'dd/mm/yyyy hh:mm', '[h]:mm:ss', 'mm:ss', 'mmm yy', '# ?/?', '0E+00', '@', '"m"0', 'General'].map(k), ['num,false,false', 'date,true,false', 'date,false,true', 'date,true,true', 'date,false,true', 'date,false,true', 'date,true,false', 'frac,false,false', 'sci,false,false', 'text,false,false', 'num,false,false', 'gen,false,false'])
  assert.equal(codeInfo('0.0%')!.pct, true); assert.equal(codeInfo('0.000')!.d, 3); assert.equal(codeInfo('#,##0')!.group, true); assert.equal(codeInfo('[h]:mm')!.long, true)
  assert.equal(foreignNames('[$-40C]mmmm'), true); assert.equal(foreignNames('[$-40C]dd/mm'), false); assert.equal(foreignNames('[$-407]mmmm'), false)
})
test('Einfache Arten genau erkannt', () => {
  assert.deepEqual(plainFormat('General'), {}); assert.deepEqual(plainFormat('#,##0.00')!.nf, { k: 'num', d: 2 }); assert.deepEqual(plainFormat('0%')!.nf, { k: 'pct', d: 0 }); assert.deepEqual(plainFormat('#,##0.00\\ [$€-407]')!.nf, { k: 'cur', cur: 'EUR' }); assert.deepEqual(plainFormat('#,##0\\ "€"')!.nf, { k: 'cur', cur: 'EUR', d: 0 }); assert.deepEqual(plainFormat('"$"#,##0.00')!.nf, { k: 'cur', cur: 'USD' })
  for (const c of ['0', '0.00', 'dd/mm/yyyy', '#,##0.00;[Red]-#,##0.00', '#,##0.00 "kg"', '0 %']) assert.equal(plainFormat(c), null, c)
})
test('Nachkommastellen ändern', () => {
  assert.equal(stepCode('0', 1), '0.0'); assert.equal(stepCode('0.0', -1), '0'); assert.equal(stepCode('0', -1), '0'); assert.equal(stepCode('#,##0.00;[Red]-#,##0.00', 1), '#,##0.000;[Red]-#,##0.000'); assert.equal(stepCode('0.00" kg"', -1), '0.0" kg"'); assert.equal(stepCode('0.00E+00', 1), '0.000E+00'); assert.equal(stepCode('hh:mm', 1), 'hh:mm'); assert.equal(stepCode('#,##0,', 1), '#,##0.0,')
})
test('Nur, was Excel in einer Datei annimmt', () => {
  const n = (s: string, k: number) => s.repeat(k)
  // Mit einer dieser Angaben lässt sich die ganze Arbeitsmappe in Excel nicht öffnen
  for (const c of ['0:0', '0:00', '00:00', '#:##', '12:00', '"a":0', '/', '0/', '/0', '0//0', '0/0/0', '?/?/?', '0/1234567', '# ?/999999', '0E+0,0', '0e+0', '0.00e+00', '[h] [m]', '[h]:[mm]', '[h]:mm:[ss]', '[Red][Blue]0', '[$-407]0 [$€-407]', '[$-407][$-409]mmmm', 'E', '0 B', '0 G', '0 N', '/d', '"x"/d', '@:1', '@/', 'General/', '0 e',
    '0.' + n('0', 130), '0' + n('%', 32), '0' + n('%', 50), n('0-', 17), n('0-', 120), `"${n('x', 126)}"`, `0;"${n('x', 120)}";"${n('x', 100)}"`, '0' + n('\\a', 84), '0' + n('"a"', 64), n('d ', 20)]) assert.equal(isCode(c), false, c)
  for (const c of ['0\\:00', '0:', '[h]:mm:ss.0', 'h/m', 'd/', '# ?/99999', '000-000-000', '0.' + n('0', 127), '0' + n('%', 31), n('0-', 16), `"${n('x', 125)}"`, '0 °C', '\\K\\W\\ 0', '0 l', 'KW 0', '[$-en-US]mmmm d, yyyy;@', '_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-']) assert.equal(isCode(c), true, c)
})
test('Fester Text bleibt Text, „Standard“ hat höchstens 15 Stellen, Farbe allein zeigt den Wert', () => {
  for (const c of ['0"%"', '0.0"%"', '"@"', '"General"', 'mm\\-dd\\-yy']) assert.equal(plainFormat(c), null, c)
  shows('de', [[1234.5, '0"%"', '1235%'], [19, '0"%"', '19%'], [1234567.891, 'General" kg"', '1234567,891 kg'], [-1234567.891, 'General;[Red]-General', '-1234567,891'], [1e-10, 'General" x"', '1E-10 x'],
    [46371.5, '[Red]', '46371,5'], [-3, '[Red]', '-3'], [7, '[>5]', '7'], [-0.4, '0;[Red]', '0,4'], ['abc', '0;0;0;[Red]', 'abc'], [23, '0 °C', '23 °C'], [23, 'KW 0', 'KW 23']])
  assert.equal(runCode(-3, '[Red]', 'de').c, '#FF0000')
})
test('Eingebaute Datumscodes folgen der Sprache, geschriebene nicht', () => {
  shows('de', [[DAY, literal('mm-dd-yy'), '12-15-26'], [DAY, literal('d-mmm-yy'), '15-Dez-26'], [DAY, literal('d-mmm'), '15-Dez'], [DAY, literal('mmm-yy'), 'Dez-26'], [DAY + 0.5, literal('m/d/yy h:mm'), '12.15.26 12:00'], [DAY, '[$-en-US]mmmm d, yyyy;@', 'December 15, 2026'], [DAY, '[$-de-DE]mmmm', 'Dezember']])
  shows('en', [[DAY, '[$-de-DE]mmmm', 'Dezember']])
  assert.equal(literal('yyyy-mm-dd'), 'yyyy-mm-dd'); assert.equal(foreignNames('[$-en-US]mmmm'), false); assert.equal(foreignNames('[$-de-DE]mmmm'), false); assert.equal(foreignNames('[$-fr-FR]mmmm'), true)
})
test('Ungültige und böswillige Codes', () => {
  for (const c of ['', '"offen', '0\\', '[Quatsch]0', 'abc', '0;0;0;0;0', '0;0;0;0', '@;@', '0 dd', '@0', '0E+', 'x'.repeat(300), '0\n0', '[h', '[>x]0', 'dd General', '0'.repeat(256)]) assert.equal(isCode(c), false, c)
  for (const c of [null, 5, {}, undefined]) assert.equal(isCode(c), false)
  assert.equal(runCode(1.5, 'Unsinn', 'de').t, '1,5')
  const t0 = performance.now()
  for (const c of ['0,'.repeat(127), '?'.repeat(120) + '/' + '?'.repeat(120), '[>'.repeat(127), '"'.repeat(255), '#'.repeat(255), '0.' + '0'.repeat(250), 'h:'.repeat(127), '0%'.repeat(127)]) for (const v of [1e308, 5e-324, -1e15, 0.1]) runCode(v, c, 'de')
  assert.ok(performance.now() - t0 < 1000)
  for (const v of [NaN, Infinity]) assert.equal(typeof runCode(v, '0', 'de').t, 'string')
})
// Die Texte unten sind in deutschem Excel gemessen (Range.Text)
test('Tag 0, der 29.02.1900 und die Wochentage davor wie in Excel', () => {
  shows('de', [[0, 'dd/mm/yyyy', '00.01.1900'], [0.5, 'dd/mm/yyyy hh:mm', '00.01.1900 12:00'], [0, 'd-mmm-yy', '00. Jan 00'], [0, 'mmmm', 'Januar'], [0, 'dddd', 'Samstag'], [1, 'ddd, dd/mm/yyyy', 'So, 01.01.1900'], [59, 'ddd, dd/mm/yyyy', 'Di, 28.02.1900'], [60, 'ddd, dd/mm/yyyy', 'Mi, 29.02.1900'], [61, 'ddd, dd/mm/yyyy', 'Do, 01.03.1900']])
  const day = { k: 'date' } as const
  for (const [v, t] of [[0, '00.01.1900'], [60, '29.02.1900'], [61, '01.03.1900']] as const) { assert.equal(show(v, day, 'de'), t); assert.equal(editText(v, day, 'de'), t); assert.deepEqual(readInput(t, 'de'), { v, nf: day }) }
  assert.equal(show(0, day, 'en'), '00/01/1900'); assert.equal(readInput('00.01.2024', 'de').v, '00.01.2024'); assert.equal(readInput('29.02.1901', 'de').v, '29.02.1901')
  assert.equal(formatCode(0, 'TT.MM.JJJJ'), '00.01.1900'); assert.equal(formatCode(1, 'TTTT'), 'Sonntag')
})
test('Trennzeichen folgen der Oberfläche, Namen der Sprache im Code; Null mit mehreren Stellen vor dem Komma', () => {
  shows('de', [[DAY, '[$-409]dd/mm/yyyy', '15.12.2026'], [DAY, '[$-409]mm/dd/yy', '12.15.26'], [0.123456, '[$-409]mm:ss.0', '57:46,6'], [DAY, '[$-409]mmmm d, yyyy', 'December 15, 2026'], [0, '##0.0E+0', '000,0E+0'], [0, '##0E+0', '000E+0'], [0, '0.00E+00', '0,00E+00']])
})
test('Prozent ohne Abstand, Dollar, Pfund und Yen vor dem Betrag', () => {
  const pct = { k: 'pct', d: 0 } as const, cur = (c: string, d?: number) => ({ k: 'cur', cur: c, ...(d === undefined ? {} : { d }) }) as const, t = (v: number, nf: NumberFormat) => show(v, nf, 'de').replace(/\u00a0/g, ' ')
  assert.deepEqual([t(0.38, pct), t(-0.385, { k: 'pct', d: 1 }), t(1234.5, pct), editText(0.385, pct, 'de')], ['38%', '-38,5%', '123450%', '38,5%'])
  shows('de', [[0.38, '0%', '38%'], [0.38, '0 %', '38 %']])
  assert.deepEqual([t(1234.5, cur('USD')), t(-1234.5, cur('USD')), t(-0.4, cur('GBP', 0)), t(1234.5, cur('GBP')), t(1234.5, cur('JPY', 0)), t(-1234.5, cur('EUR')), t(1234.5, cur('CHF')), t(1234.5, cur('CAD'))], ['$1.234,50', '-$1.234,50', '£0', '£1.234,50', '¥1.235', '-1.234,50 €', '1.234,50 CHF', '1.234,50 CAD'])
  assert.deepEqual(readInput('¥1.200', 'de'), { v: 1200, nf: cur('JPY', 0) }); assert.deepEqual(readInput('12,50 ¥', 'de'), { v: 12.5, nf: cur('JPY') })
  // Anzeige und Datei sagen dasselbe
  for (const c of ['EUR', 'USD', 'GBP', 'JPY', 'CHF', 'CAD']) for (const d of [0, 2]) for (const v of [1234.5, -1234.5, 0]) assert.equal(t(v, cur(c, d)), runCode(v, String(writeFormat(cur(c, d))), 'de').t.replace(/\u00a0/g, ' '), c)
  assert.deepEqual(plainFormat('[$¥-411]#,##0')!.nf, cur('JPY', 0)); for (const x of ['[$¥-804]#,##0', '[$￥-411]#,##0', '#,##0.00 [$JPY]']) assert.equal(plainFormat(x), null, x)
  assert.deepEqual([readCode('[$¥-411]#,##0').nf, readCode('[$¥-804]#,##0.00').nf], [cur('JPY', 0), cur('CNY')])
})
// [/feature:cellformat]
