// Funktionen und Verhalten des Rechenkerns. Erwartungswerte stammen nicht aus dem eigenen Code.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isError, toLocal, type Value } from '../src/office/formula.ts'
import { compute, spillOwner } from '../src/office/compute.ts'
import type { Cell, Table } from '../src/office/table.ts'

const DATA: Record<string, Value> = {A1:1,A2:2,A3:3,A4:4,A5:5,A6:6,B1:10,B2:20,B3:20,B4:-5,B5:7.5,B6:100,C1:'Apfel',C2:'birne',C3:'Äpfel',C4:'Apfelmus',C5:'Zimt',C6:'12',D1:true,D3:'x',E1:40000,E2:40031,E3:40059,E4:40100,E5:44196,E6:60,
 F1:'Baum',F2:'Apfel',F3:'Kirsche',F4:'Birne',F5:'Apfel',F6:'Birne',G1:'Höhe',G2:18,G3:12,G4:13,G5:14,G6:9,H1:'Ertrag',H2:14,H3:10,H4:9,H5:10,H6:8,I1:'Gewinn',I2:105,I3:105,I4:96,I5:75,I6:76.8,
 J1:'Baum',K1:'Höhe',J2:'Apfel',K2:'>10',J3:'Birne',L1:-70000,L2:12000,L3:15000,L4:18000,L5:21000,L6:26000,M1:-10000,M2:2750,M3:4250,M4:3250,M5:2750,N1:39448,N2:39508,N3:39751,N4:39859,N5:39904,
 O1:79,O2:85,O3:78,O4:85,O5:50,O6:81,P1:70,P2:79,P3:89}
const table = (cells: Record<string, Cell>, more: Partial<Table> = {}): Table => ({ format: 'dmtable', version: 1, lang: 'en', sheets: [{ id: 's', name: 'D', cells }], ...more })
const data = Object.fromEntries(Object.entries(DATA).map(([k, v]) => [k, { v } as Cell]))
const out = (v: Value | undefined) => isError(v) ? v.err : v
const calc = (f: string, cells: Record<string, Cell> = data, more: Partial<Table> = {}) => out(compute(table({ ...cells, AA99: { f } }, more)).s.get('AA99'))
const near = (a: unknown, b: unknown, f: string) => typeof a === 'number' && typeof b === 'number' ? assert.ok(Math.abs(a - b) <= 2e-7 * Math.max(1e-3, Math.abs(b)), `${f}: ${a} statt ${b}`) : assert.equal(a, b, f)

// Formel → Ergebnis von Euro-Office (x2t) mit denselben Daten, Zahlen wie dort angezeigt
const OTHER = String.raw`
SUM(A1:A6,"3",TRUE) → 25
PRODUCT(A1:A6) → 720
SUMSQ(3,4) → 25
SUMX2MY2(A1:A6,B1:B6) → -10890.25
SUMXMY2(A1:A6,B1:B6) → 9617.25
TRUNC(-8.97,1) → -8.9
MROUND(10,3) → 9
MROUND(-10,-3) → -9
MROUND(1.3,0.2) → 1.4
MROUND(5,-2) → #NUM!
CEILING(2.5,1) → 3
CEILING(-2.5,-2) → -4
CEILING(-2.5,2) → -2
CEILING(1.5,0.1) → 1.5
FLOOR(-2.5,-2) → -2
FLOOR(0.234,0.01) → 0.23
CEILING.MATH(24.3,5) → 25
CEILING.MATH(-8.1,2) → -8
CEILING.MATH(-5.5,2,-1) → -6
FLOOR.MATH(-8.1,2) → -10
FLOOR.MATH(-5.5,2,-1) → -4
EVEN(-1) → -2
ODD(1.5) → 3
ODD(0) → 1
EVEN(3) → 4
SIGN(-3) → -1
QUOTIENT(-10,3) → -3
GCD(24,36) → 12
LCM(24,36) → 72
FACT(5.9) → 120
FACTDOUBLE(7) → 105
COMBIN(8,2) → 28
COMBINA(4,3) → 20
PERMUT(100,3) → 970200
PERMUTATIONA(3,2) → 9
MULTINOMIAL(2,3,4) → 1260
MOD(-3,2) → 1
MOD(3,-2) → -1
MOD(5.5,0) → #DIV/0!
LOG(86,2.7182818) → 4.454347343
LN(0) → #NUM!
EXP(2) → 7.389056099
ATAN2(-1,-1) → -2.35619449
ACOT(2) → 0.463647609
COT(30) → -0.156119952
SEC(1) → 1.850815718
CSC(15) → 1.537780562
ASINH(-2.5) → -1.647231146
ACOSH(10) → 2.993222846
ATANH(-0.1) → -0.100335348
SQRTPI(2) → 2.506628275
RADIANS(270) → 4.71238898
DEGREES(PI()) → 180
ROMAN(499) → CDXCIX
ARABIC("MCMXCIX") → 1999
BASE(15,2,10) → 0000001111
DECIMAL("FF",16) → 255
DEC2BIN(-100) → 1110011100
DEC2HEX(-54) → FFFFFFFFCA
BIN2DEC(1111111111) → -1
HEX2DEC("FFFFFFFF5B") → -165
MDETERM({1,3,8,5;1,3,6,1;1,1,1,0;7,3,10,2}) → 88
INDEX(MMULT({1,3;7,2},{2,0;0,2}),2,1) → 14
INDEX(MINVERSE({1,2,1;3,4,-1;0,2,0}),1,2) → 0.25
AGGREGATE(9,6,B1:B6) → 152.5
AGGREGATE(14,6,B1:B6,2) → 20
AGGREGATE(15,6,B1:B6/(A1:A6>2),1) → -5
AGGREGATE(4,6,B1:B6) → 100
SUBTOTAL(9,B1:B6) → 152.5
SUBTOTAL(1,B1:B6) → 25.41666667
SUBTOTAL(7,B1:B6) → 37.69670631
SUMPRODUCT((C1:C6="Apfel")*B1:B6) → 10
SUMPRODUCT(--(A1:A6>2),B1:B6) → 122.5
AVERAGEA(A1:A3,D1:D3) → 1.4
MAXA(D1:D3) → 1
MODE(5.6,4,4,3,2,4) → 4
MODE.SNGL(B1:B6) → 20
MODE(1,2,3) → #N/A
RANK(20,B1:B6) → 2
RANK.AVG(20,B1:B6) → 2.5
RANK.EQ(20,B1:B6,1) → 4
PERCENTILE(A1:A6,0.3) → 2.5
PERCENTILE.EXC(A1:A6,0.25) → 1.75
PERCENTILE.EXC(A1:A6,0.01) → #NUM!
QUARTILE(B1:B6,1) → 8.125
QUARTILE.EXC(B1:B6,3) → 40
PERCENTRANK(B1:B6,10) → 0.4
PERCENTRANK(B1:B6,15) → 0.5
PERCENTRANK.EXC(B1:B6,15) → 0.5
STDEV(B1:B6) → 37.69670631
STDEV.P(B1:B6) → 34.41222732
VAR.S(B1:B6) → 1421.041667
VARPA(D1:D3) → 0.25
AVEDEV(B1:B6) → 24.86111111
DEVSQ(B1:B6) → 7105.208333
GEOMEAN(A1:A6) → 2.993795166
HARMEAN(A1:A6) → 2.448979592
TRIMMEAN(B1:B6,0.4) → 14.375
{SUM(FREQUENCY(O1:O6,P1:P3)*{1;10;100;1000})} → 321
CORREL(A1:A6,B1:B6) → 0.549457719
SLOPE(B1:B6,A1:A6) → 11.07142857
INTERCEPT(B1:B6,A1:A6) → -13.33333333
FORECAST(9,B1:B6,A1:A6) → 86.30952381
{SUM(TREND(B1:B6,A1:A6))} → 152.5
COVARIANCE.S(A1:A6,B1:B6) → 38.75
SKEW(B1:B6) → 2.111360471
KURT(B1:B6) → 4.828947943
STANDARDIZE(42,40,1.5) → 1.333333333
LARGE(B1:B6,3) → 20
SMALL(B1:B6,2) → 7.5
COUNT(A1:D6) → 12
COUNTA(A1:D6) → 20
COUNTBLANK(D1:D6) → 4
COUNTIF(C1:C6,"apfel*") → 2
COUNTIF(C1:C6,"?pfel") → 2
COUNTIF(C1:C6,"<>apfel") → 5
COUNTIF(D1:D6,"<>x") → 5
COUNTIF(D1:D6,"") → 4
COUNTIF(C1:C6,12) → 1
COUNTIF(C1:C6,"12") → 1
COUNTIF(D1:D6,TRUE) → 1
COUNTIF(B1:B6,">="&B2) → 3
COUNTIF(B1:B6,"20") → 2
SUMIF(B1:B6,">10") → 140
SUMIFS(B1:B6,A1:A6,">1",C1:C6,"*i*") → 27.5
AVERAGEIFS(B1:B6,A1:A6,">1",A1:A6,"<5") → 11.66666667
MAXIFS(B1:B6,A1:A6,"<3") → 20
MINIFS(B1:B6,A1:A6,">9") → 0
XOR(TRUE,TRUE,TRUE) → TRUE
AND(D1:D3) → TRUE
OR(FALSE,0) → FALSE
IF(D2,"a","b") → b
IFERROR(1/0,"f") → f
IFNA(NA(),"n") → n
IFS(FALSE,1,TRUE,2) → 2
SWITCH(3,1,"a",2,"b","c") → c
SWITCH(9,1,"a") → #N/A
ISERR(NA()) → FALSE
ISNA(NA()) → TRUE
ISERROR(#REF!) → TRUE
ISNONTEXT(D2) → TRUE
ISLOGICAL(D1) → TRUE
ISEVEN(-1) → FALSE
ISODD(2.5) → FALSE
ISBLANK(D2) → TRUE
ISREF(D2) → TRUE
ISREF(1) → FALSE
N("abc") → 0
N(D1) → 1
TYPE(1) → 1
TYPE("a") → 2
TYPE(TRUE) → 4
TYPE({1,2}) → 64
ERROR.TYPE(#DIV/0!) → 2
ERROR.TYPE(1) → #N/A
VLOOKUP(3.7,A1:B6,2) → 20
VLOOKUP("birne",C1:E6,3,FALSE) → 40031
VLOOKUP(7,A1:B6,2,0) → #N/A
VLOOKUP(0,A1:B6,2) → #N/A
HLOOKUP(10,B1:B3,3,0) → 20
LOOKUP(4.2,A1:A6,B1:B6) → -5
LOOKUP(2,1/(C1:C6="Apfel"),B1:B6) → 10
INDEX(A1:C6,2,3) → birne
INDEX(A1:C1,2) → 10
SUM(INDEX(A1:B6,0,2)) → 152.5
INDEX(A1:B6,7,1) → #REF!
MATCH(20,B1:B6,0) → 2
MATCH(4.5,A1:A6,1) → 4
MATCH("a*",C1:C6,0) → 1
MATCH("x",C1:C6,0) → #N/A
XMATCH(4.5,A1:A6,-1) → 4
XLOOKUP("birne",C1:C6,B1:B6) → 20
XLOOKUP("q",C1:C6,B1:B6,"weg") → weg
XLOOKUP(20,B1:B6,C1:C6,"",0,-1) → Äpfel
CHOOSE(2,"a","b") → b
CHOOSE(4,"a","b") → #VALUE!
SUM(OFFSET(A1,1,1,2,1)) → 40
SUM(OFFSET(A1:A2,2,0)) → 7
SUM(INDIRECT("D!A1:A3")) → 6
INDIRECT("D!R2C2",FALSE) → 20
ADDRESS(2,3) → $C$2
ADDRESS(2,3,2) → C$2
ADDRESS(2,3,4) → C2
ADDRESS(2,3,1,TRUE,"Blatt 1") → 'Blatt 1'!$C$2
ROWS(A1:C4) → 4
COLUMNS(A1:C4) → 3
ROW(D!B3) → 3
SUM(TRANSPOSE(A1:B2)*{1,1;10,10}) → 303
HYPERLINK("http://x","da") → da
SUM(SORT(B1:B6,1,-1)*{1;0;0;0;0;10}) → 50
INDEX(SORT(B1:B6,1,-1),2) → 20
SUM(UNIQUE(B1:B6)) → 132.5
SUM(FILTER(B1:B6,A1:A6>3)) → 102.5
TEXTJOIN(",",FALSE,D1:D4) → TRUE,,x,
TEXTJOIN("-",TRUE,SEQUENCE(2,3,5,2)) → 5-7-9-11-13-15
TEXTJOIN(",",TRUE,UNIQUE(F2:F6)) → Apfel,Kirsche,Birne
TEXTJOIN(",",TRUE,SORTBY(C1:C4,B1:B4,-1)) → birne,Äpfel,Apfel,Apfelmus
CONCAT(A1:B2) → 110220
PROPER("2-cent's worth 76budget") → 2-Cent'S Worth 76Budget
TRIM("  a   b ") → a b
CLEAN(CHAR(9)&"Text"&CHAR(10)) → Text
REPT("-*",3) → -*-*-*
CODE("A") → 65
CHAR(228) → ä
UNICHAR(66) → B
UNICODE("B") → 66
EXACT("a","A") → FALSE
FIXED(1234.567,1) → 1,234.6
FIXED(-1234.567,-1) → -1,230
FIXED(44.332) → 44.33
FIXED(1234.567,1,TRUE) → 1234.6
VALUE("1,000") → 1000
VALUE("") → #VALUE!
NUMBERVALUE("2.500,27",",",".") → 2500.27
NUMBERVALUE("3.5%") → 0.035
SUBSTITUTE("Quarter 1, 2011","1","2",3) → Quarter 1, 2012
REPLACE("abcdefghijk",6,5,"*") → abcde*k
FIND("M","Miriam McGovern",3) → 8
SEARCH("e","Statements",6) → 7
SEARCH("?ar*n","abc margin") → 5
TEXTAFTER("abc","x") → #N/A
TEXTJOIN("|",FALSE,TEXTSPLIT("a=1;b=2","=",";")) → a|1|b|2
DATEVALUE("2011-08-22") → 40777
TIMEVALUE("18:30") → 0.770833333
DATE(108,1,2) → 39449
DATE(2008,14,2) → 39846
DATE(2008,1,-15) → 39432
DAY(60) → 29
DAY(0) → 0
MONTH(0) → 1
WEEKDAY(39492) → 5
WEEKDAY(39492,2) → 4
WEEKDAY(39492,3) → 3
WEEKDAY(39492,12) → 3
WEEKDAY(39492,17) → 5
WEEKNUM(40977) → 10
WEEKNUM(40977,2) → 11
WEEKNUM(40977,21) → 10
ISOWEEKNUM(40977) → 10
DAYS360(E1,E3) → 57
DAYS360(40574,40602) → 28
DAYS360(40574,40602,TRUE) → 28
DAYS360(40602,40633) → 30
YEARFRAC(40909,41120) → 0.580555556
YEARFRAC(40909,41120,1) → 0.576502732
YEARFRAC(40909,41120,3) → 0.578082192
YEARFRAC(E1,E5,1) → 11.4880219
YEARFRAC(E1,E5,0) → 11.48611111
EDATE(40574,1) → 40602
EOMONTH(40574,-3) → 40482
DATEDIF(36892,37622,"Y") → 2
DATEDIF(37043,37483,"D") → 440
DATEDIF(37043,37483,"YD") → 75
DATEDIF(36921,37682,"YM") → 1
DATEDIF(5,1,"d") → #NUM!
NETWORKDAYS(41183,41334) → 110
NETWORKDAYS.INTL(38718,38748) → 22
NETWORKDAYS.INTL(38718,38748,7,{38719,38733}) → 21
NETWORKDAYS.INTL(38718,38748,"0010001",{38719,38733}) → 20
NETWORKDAYS.INTL(38776,38748) → -21
WORKDAY(39722,151) → 39933
WORKDAY.INTL(40909,30,11) → 40943
WORKDAY.INTL(40909,90,11) → 41013
HOUR(0.75) → 18
MINUTE(0.7813) → 45
SECOND(0.7813) → 4
TIME(16,48,10) → 0.700115741
TIME(27,0,0) → 0.125
PMT(0.08/12,10,10000) → -1037.032089
PMT(0.08/12,10,10000,0,1) → -1030.164327
FV(0.06/12,10,-200,-500,1) → 2581.403374
PV(0.08/12,240,500) → -59777.14585
NPER(0.12/12,-100,-1000,10000,1) → 59.67386567
RATE(48,-200,8000) → 0.007701472
IPMT(0.1/12,1,36,8000) → -66.66666667
IPMT(0.1,3,3,8000) → -292.4471299
PPMT(0.1/12,1,24,2000) → -75.62318601
PPMT(0.08,10,10,200000) → -27598.05346
IPMT(0.1/12,2,36,8000,0,1) → -64.53329892
ISPMT(0.1/12,1,36,8000000) → -64814.81481
CUMIPMT(0.09/12,360,125000,13,24,0) → -11135.23213
CUMPRINC(0.09/12,360,125000,13,24,0) → -934.1071234
CUMIPMT(0.09/12,360,125000,1,1,1) → 0
NPV(0.1,-10000,3000,4200,6800) → 1188.443412
NPV(0.08,L2:L6)+L1 → 1390.963786
IRR(L1:L5) → -0.021244848
IRR(L1:L6) → 0.086630948
IRR(L1:L3,-0.1) → -0.443506941
XNPV(0.09,M1:M5,N1:N5) → 2086.647602
XIRR(M1:M5,N1:N5,0.1) → 0.373362534
MIRR({-120000;39000;30000;21000;37000;46000},0.1,0.12) → 0.12609413
SLN(30000,7500,10) → 2250
SYD(30000,7500,10,1) → 4090.909091
DB(1000000,100000,6,1,7) → 186083.3333
DB(1000000,100000,6,2,7) → 259639.4167
DB(1000000,100000,6,7,7) → 15845.09847
DDB(2400,300,3650,1) → 1.315068493
DDB(2400,300,10,10) → 22.1225472
DDB(2400,300,10,2,1.5) → 306
EFFECT(0.0525,4) → 0.053542667
NOMINAL(0.053543,4) → 0.05250032
PDURATION(0.025,2000,2200) → 3.859866163
FVSCHEDULE(1,{0.09,0.11,0.1}) → 1.33089
DSUM(F1:I6,"Gewinn",J1:J2) → 180
DSUM(F1:I6,"Gewinn",J1:K3) → 352.8
DCOUNT(F1:I6,"Höhe",J1:K2) → 2
DCOUNTA(F1:I6,"Gewinn",J1:K2) → 2
DMAX(F1:I6,"Gewinn",J1:J3) → 105
DMIN(F1:I6,4,J1:K2) → 75
DAVERAGE(F1:I6,"Ertrag",J1:K2) → 12
DGET(F1:I6,"Ertrag",J1:K2) → #NUM!
DGET(F1:I6,"Ertrag",J1:J3) → #NUM!
DSTDEV(F1:I6,"Ertrag",J1:J3) → 2.62995564
DVARP(F1:I6,"Ertrag",J1:J3) → 5.1875
DPRODUCT(F1:I6,"Ertrag",J1:K2) → 140
0.5-0.4-0.1 → -2.77556E-17
(43.1-43.2)+1 → 0.9
1=1.0000000000000001 → TRUE
"a"="A" → TRUE
"10"+5 → 15
"abc"+1 → #VALUE!
TRUE+1 → 2
-2^2 → 4
2^-1 → 0.5
5%*200 → 10
"a"&1.5 → a1.5
A1:A6 A3:C3 → 3
D2="" → TRUE
D2=0 → TRUE
"x">5 → TRUE
TRUE>"x" → TRUE
TEXT(1234.5,"#,##0.00") → 1,234.50
TEXT(0.285,"0.0%") → 28.5%
TEXT(40000,"dd.mm.yyyy") → 06.07.2009
TEXT(40000,"mmmm") → July
TEXT(1.5,"[h]:mm") → 36:00
TEXT(-5,"0;(0)") → (5)
SUM(TAKE(B1:B6,2)) → 30
SUM(DROP(B1:B6,-2)) → 45
SUM(CHOOSECOLS(A1:B6,2)) → 152.5
SUM(VSTACK(A1:A3,B1:B2)) → 36
COLUMNS(HSTACK(A1:B2,A1:A2)) → 3
SUM(TOCOL(A1:B2)) → 33
INDEX(WRAPROWS(SEQUENCE(5),2,0),3,2) → 0
`.trim().split('\n').map(x => x.split(' → '))

describe('Funktionen', () => {
  it('gleiche Ergebnisse wie ein anderes Programm', () => {
    for (const [f, want] of OTHER) {
      const v = calc(f.replace(/^\{|\}$/g, f[0] === '{' ? '' : '$&')), text = typeof v === 'boolean' ? String(v).toUpperCase() : v
      const n = typeof v === 'number' && /^-?[\d.,]+(E[+-]?\d+)?$/i.test(want ?? '') ? Number(want.replace(/,/g, '')) : null
      if (n !== null) near(v, n, f); else assert.equal(String(text), want ?? '', f)
    }
  })
  it('wo das andere Programm abweicht, gilt die Hilfe von Excel', () => {
    const want: [string, Value][] = [['FLOOR(-2.5,2)', -4], ['COUNTIF(C1:C6,">b")', 2], ['SUMIF(C1:C6,"Apfel*",B1)', 5], ['VLOOKUP("Apf*s",C1:E6,3,0)', 40100], ['XMATCH(4.5,A1:A6,1)', 5], ['T(19)', ''], ['T("x")', 'x'], ['AREAS((A1:A2,B1))', 2],
      ['LEFT("abc",0)', ''], ['MID("Fluid Flow",7,20)', 'Flow'], ['MID("abc",0,1)', '#VALUE!'], ['CODE("€")', 128], ['NUMBERVALUE("")', 0], ['TEXTAFTER("Red riding hood\'s, red hood","RED",2,1)', ' hood'], ['YEARFRAC(40602,40633,0)', 30 / 360],
      ['DATEDIF(36921,37682,"MD")', 0], ['RRI(96,10000,11000)', 1.1 ** (1 / 96) - 1], ['LET(x,5,y,x*2,x+y)', 15], ['SUM(MAP(A1:A3,LAMBDA(x,x*x)))', 14], ['REDUCE(0,A1:A6,LAMBDA(a,b,a+b))', 21], ['SUM(BYROW(A1:B3,LAMBDA(r,MAX(r))))', 50], ['1/3&""', '0.333333333333333'], ['SUM((A1:A3,B1:B2))', 36],
      ['STDEVA(A1:A3,D1:D3)', Math.sqrt(5.2 / 4)], ['LAMBDA(a,b,a*b)(6,7)', 42]]
    for (const [f, w] of want) near(calc(f), w, f)
  })
  it('leere Zellen, Text als Zahl, Vergleiche', () => {
    const c: Record<string, Cell> = { A1: { v: '5' }, A2: { v: 5 }, A3: { f: '""' }, B1: { v: 'Müller' }, B2: { v: 'a*b' }, B3: { v: 'axb' }, B4: { v: 46000 } }
    const want: [string, Value][] = [['A1=A2', false], ['A1+A2', 10], ['SUM(A1:A2)', 5], ['Z9', 0], ['Z9=""', true], ['Z9=0', true], ['A3=0', false], ['A3+1', '#VALUE!'], ['COUNT(A1:A4)', 1], ['COUNTA(A1:A4)', 3], ['COUNTBLANK(A1:A4)', 2], ['COUNTIF(A1:A2,5)', 2], ['"MÜLLER"=B1', true],
      ['COUNTIF(B1:B3,"a~*b")', 1], ['COUNTIF(B1:B3,"a*b")', 2], ['COUNTIF(A:A,"")', 1048574], ['SUM(2:2)', 5], ['B4>DATE(2025,1,1)', true], ['COUNTIF(B4,">"&DATE(2025,1,1))', 1], ['IF(Z9,1,2)', 2], ['10%', .1], ['200*10%', 20], ['Z9&"x"', 'x'], ['MATCH("a~*b",B1:B3,0)', 2]]
    for (const [f, w] of want) near(calc(f, c), w, f)
  })
  it('Datumsangaben mit Monatsnamen', () => {
    for (const x of ['1. Mai 2026', '1-Mai-26', 'May 1, 2026', '1 May 2026', '01.05.2026', '2026-05-01']) assert.equal(calc(`DATEVALUE("${x}")`), 46143, x)
    for (const x of ['1. Foo 2026', '31. Februar 2026', 'Mai']) assert.equal(calc(`DATEVALUE("${x}")`), '#VALUE!', x)
  })
  it('@ nimmt den Wert der eigenen Zeile', () => {
    const v = compute(table({ A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B2: { f: '@A1:A3*10' }, B9: { f: '@A1:A3' }, C5: { f: '@INDEX(A1:A3,2)' } })).s
    assert.deepEqual(['B2', 'B9', 'C5'].map(k => out(v.get(k))), [20, '#VALUE!', 2])
  })
  it('Bezüge aus INDIREKT und BEREICH.VERSCHIEBEN rechnen in der richtigen Reihenfolge', () => {
    const v = compute(table({ A1: { f: 'INDIRECT("B"&1)+1' }, B1: { f: 'OFFSET(C1,0,1)*2' }, D1: { f: '3+E1' }, E1: { v: 4 }, F1: { f: 'SUM(OFFSET(A1,0,0,1,2))' }, G1: { f: 'INDIRECT("G1")' }, G2: { f: 'INDIRECT("Weg!A1")' } })).s
    assert.deepEqual(['A1', 'B1', 'F1', 'G1', 'G2'].map(k => out(v.get(k))), [15, 14, 29, '#CIRC!', '#REF!'])
  })
  it('Namen der Funktionen in beiden Sprachen', () => {
    assert.equal(toLocal('INDEX(A1:B2,MATCH(1,A1:A2,0),2)', 'de'), 'INDEX(A1:B2;VERGLEICH(1;A1:A2;0);2)'); assert.equal(toLocal('GETPIVOTDATA(A1)', 'de'), 'PIVOTDATENZUORDNEN(A1)')
  })
})

describe('Überlauf', () => {
  const at = (cells: Record<string, Cell>, more: Partial<Table> = {}) => { const v = compute(table(cells, more)); return { get: (k: string) => out(v.s.get(k)), owner: (k: string) => spillOwner(v, 's', k) } }
  it('füllt die Zellen darunter und daneben, A1# meint den ganzen Bereich', () => {
    const x = at({ A1: { f: 'SEQUENCE(3,2)' }, D1: { f: 'SUM(A1#)' }, D2: { f: 'SUM(A1:B9)' }, D3: { f: 'A3*2' } })
    assert.deepEqual(['A1', 'B1', 'A3', 'B3', 'D1', 'D2', 'D3'].map(x.get), [1, 2, 5, 6, 21, 21, 10]); assert.equal(x.owner('B3'), 'A1'); assert.equal(x.owner('A1'), undefined)
  })
  it('belegte Zellen, der Rand und verbundene Zellen ergeben #SPILL!', () => {
    assert.deepEqual([at({ A1: { f: 'SEQUENCE(3)' }, A2: { v: 'x' } }).get('A1'), at({ A99999: { f: 'SEQUENCE(3)' } }).get('A99999')], ['#SPILL!', '#SPILL!'])
    const t = table({ A1: { f: 'SEQUENCE(3)' } }); t.sheets[0].merges = { A2: [1, 2] }; assert.equal(out(compute(t).s.get('A1')), '#SPILL!')
    const x = at({ A1: { f: 'SEQUENCE(3)' }, A2: { v: 'x' } }); assert.equal(x.get('A2'), 'x'); assert.equal(x.get('A3'), undefined)
  })
  it('hängt ein Überlauf von sich selbst ab, kommt die Rechnung trotzdem zur Ruhe', () => {
    assert.match(String(at({ A1: { f: 'SEQUENCE(COUNTA(A1:A20)+1)' } }).get('A1')), /^#/); assert.match(String(at({ A1: { f: 'SEQUENCE(1+COUNT(B1:B9))' }, B1: { f: 'SEQUENCE(1+COUNT(A1:A9))' } }).get('A1')), /^#|^1$/)
  })
  it('FILTER, SORT und UNIQUE folgen ihren Daten', () => {
    const cells: Record<string, Cell> = { A1: { v: 'b' }, A2: { v: 'a' }, A3: { v: 'b' }, C1: { f: 'SORT(UNIQUE(A1:A3))' }, D1: { f: 'FILTER(A1:A3,A1:A3="z","nichts")' }, E1: { f: 'FILTER(A1:A3,A1:A3="z")' } }
    const x = at(cells); assert.deepEqual(['C1', 'C2', 'C3', 'D1', 'E1'].map(x.get), ['a', 'b', undefined, 'nichts', '#CALC!'])
    assert.equal(at({ ...cells, A2: { v: 'c' }, A3: { v: 'd' } }).get('C3'), 'd')
  })
})

describe('Grenzen für Formeln aus fremden Dateien', () => {
  const quick = (f: string, want: RegExp) => { const t0 = performance.now(), v = String(calc(f, { A1: { v: 'a'.repeat(30000) + 'b' }, A2: { v: 1 } })); assert.match(v, want, f); assert.ok(performance.now() - t0 < 8000, `${f}: zu langsam`) }
  it('Speicher und Zeit bleiben begrenzt', () => {
    quick('SUM(SEQUENCE(1000000,16000))', /^#/); quick('LEN(REPT("abc",99999999))', /^#/); quick('SUM(RANDARRAY(99999,99999))', /^#/)
    quick('LET(f,LAMBDA(g,n,g(g,n+1)),f(f,1))', /^#/); quick('REDUCE("x",SEQUENCE(9999),LAMBDA(a,b,a&a))', /^#/); quick('SUM(MAP(SEQUENCE(700,700),LAMBDA(x,SUM(SEQUENCE(700,700)))))', /^#/)
    quick('COUNTIF(A1,"*a*a*a*a*a*a*a*a*a*a*c")', /^0$/); quick('SEARCH("a*a*a*a*a*a*a*a*c",A1)', /^#/); quick('MMULT(SEQUENCE(900,900),SEQUENCE(900,900))', /./)
    quick('('.repeat(5000) + '1' + ')'.repeat(5000), /^#NAME\?$/); quick('-'.repeat(20000) + '1', /^(#.*|-?1)$/)
  })
  it('viele teure Formeln zusammen haben eine gemeinsame Grenze', () => {
    const cells = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`B${i + 1}`, { f: `SUMPRODUCT(SEQUENCE(700,700)*${i})` }])), t0 = performance.now()
    compute(table(cells)); assert.ok(performance.now() - t0 < 60000)
  })
})
