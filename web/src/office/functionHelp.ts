// Kurze Erklärung je Funktion für Auswahl und Vorschläge beim Tippen. Schlüssel: englischer Name; der deutsche kommt aus functionNames.ts. Seltenere stehen in functionHelpMore.ts.
// Argumente in [ ] sind freiwillig, „…“ heißt: weitere möglich. Vollständigkeit prüft tests/officeFunctions.test.ts.
import type { Lang } from './formula.ts'
import { MORE_HELP } from './functionHelpMore.ts'

export type Topic = 'math' | 'stat' | 'logic' | 'lookup' | 'date' | 'text' | 'pay' | 'info' | 'data'
export const TOPICS: Record<Topic, Record<Lang, string>> = {
  math: { de: 'Rechnen', en: 'Math' }, stat: { de: 'Statistik', en: 'Statistics' }, logic: { de: 'Logik', en: 'Logic' },
  lookup: { de: 'Nachschlagen', en: 'Lookup' }, date: { de: 'Datum und Uhrzeit', en: 'Date and time' }, text: { de: 'Text', en: 'Text' }, pay: { de: 'Finanzen', en: 'Finance' },
  info: { de: 'Prüfen', en: 'Information' }, data: { de: 'Datenbank', en: 'Database' },
}
/** Die häufigsten Funktionen, für den Anfang der Auswahl */
export const COMMON = ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN']
/** Selten gebraucht: hinter den anderen */
export const isRare = (en: string) => en in MORE_HELP

export interface FunctionHelp { topic: Topic; args: Record<Lang, string[]>; text: Record<Lang, string> }
const f = (topic: Topic, de: string, en: string, textDe: string, textEn: string): FunctionHelp =>
  ({ topic, args: { de: de ? de.split(' | ') : [], en: en ? en.split(' | ') : [] }, text: { de: textDe, en: textEn } })

export const FUNCTION_HELP: Record<string, FunctionHelp> = {
  // Rechnen
  SUM: f('math', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Addiert alle Zahlen.', 'Adds all numbers.'),
  SUMIF: f('math', 'Bereich | Bedingung | [Summenbereich]', 'range | criterion | [sum range]', 'Addiert die Zahlen, die eine Bedingung erfüllen.', 'Adds the numbers that meet a condition.'),
  SUMIFS: f('math', 'Summenbereich | Bereich1 | Bedingung1 | …', 'sum range | range1 | criterion1 | …', 'Addiert die Zahlen, die mehrere Bedingungen erfüllen.', 'Adds the numbers that meet several conditions.'),
  SUMPRODUCT: f('math', 'Bereich1 | [Bereich2] | …', 'range1 | [range2] | …', 'Multipliziert die Werte der Bereiche zeilenweise und addiert die Ergebnisse.', 'Multiplies the values of the ranges row by row and adds the results.'),
  SUBTOTAL: f('math', 'Funktion | Bereich1 | …', 'function | range1 | …', 'Berechnet ein Teilergebnis, zum Beispiel mit 9 die Summe oder mit 1 den Mittelwert.', 'Calculates a subtotal, for example the sum with 9 or the average with 1.'),
  PRODUCT: f('math', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Multipliziert alle Zahlen.', 'Multiplies all numbers.'),
  ROUND: f('math', 'Zahl | [Stellen]', 'number | [digits]', 'Rundet kaufmännisch auf die angegebenen Nachkommastellen.', 'Rounds to the given number of decimal places.'),
  ROUNDUP: f('math', 'Zahl | [Stellen]', 'number | [digits]', 'Rundet von null weg auf die angegebenen Nachkommastellen.', 'Rounds away from zero to the given number of decimal places.'),
  ROUNDDOWN: f('math', 'Zahl | [Stellen]', 'number | [digits]', 'Rundet zur Null hin auf die angegebenen Nachkommastellen.', 'Rounds toward zero to the given number of decimal places.'),
  CEILING: f('math', 'Zahl | Schritt', 'number | step', 'Rundet auf das nächste Vielfache des Schritts auf, zum Beispiel auf volle 5 €.', 'Rounds up to the next multiple of the step, for example to the next 5.'),
  FLOOR: f('math', 'Zahl | Schritt', 'number | step', 'Rundet auf das vorherige Vielfache des Schritts ab.', 'Rounds down to the previous multiple of the step.'),
  INT: f('math', 'Zahl', 'number', 'Rundet auf die nächste kleinere ganze Zahl ab.', 'Rounds down to the next lower whole number.'),
  ABS: f('math', 'Zahl', 'number', 'Gibt die Zahl ohne Vorzeichen zurück.', 'Returns the number without its sign.'),
  MOD: f('math', 'Zahl | Teiler', 'number | divisor', 'Gibt den Rest einer Division zurück.', 'Returns the remainder of a division.'),
  POWER: f('math', 'Zahl | Exponent', 'number | exponent', 'Potenziert eine Zahl.', 'Raises a number to a power.'),
  SQRT: f('math', 'Zahl', 'number', 'Berechnet die Quadratwurzel.', 'Calculates the square root.'),
  PI: f('math', '', '', 'Gibt die Kreiszahl Pi zurück.', 'Returns the number pi.'),
  // Statistik
  AVERAGE: f('stat', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Berechnet den Mittelwert.', 'Calculates the average.'),
  AVERAGEIF: f('stat', 'Bereich | Bedingung | [Mittelwertbereich]', 'range | criterion | [average range]', 'Berechnet den Mittelwert der Zahlen, die eine Bedingung erfüllen.', 'Calculates the average of the numbers that meet a condition.'),
  AVERAGEIFS: f('stat', 'Mittelwertbereich | Bereich1 | Bedingung1 | …', 'average range | range1 | criterion1 | …', 'Berechnet den Mittelwert der Zahlen, die mehrere Bedingungen erfüllen.', 'Calculates the average of the numbers that meet several conditions.'),
  MEDIAN: f('stat', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Gibt den mittleren Wert der sortierten Zahlen zurück.', 'Returns the middle value of the sorted numbers.'),
  MIN: f('stat', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Gibt die kleinste Zahl zurück.', 'Returns the smallest number.'),
  MAX: f('stat', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Gibt die größte Zahl zurück.', 'Returns the largest number.'),
  MINIFS: f('stat', 'Wertebereich | Bereich1 | Bedingung1 | …', 'value range | range1 | criterion1 | …', 'Gibt die kleinste Zahl zurück, die alle Bedingungen erfüllt.', 'Returns the smallest number that meets all conditions.'),
  MAXIFS: f('stat', 'Wertebereich | Bereich1 | Bedingung1 | …', 'value range | range1 | criterion1 | …', 'Gibt die größte Zahl zurück, die alle Bedingungen erfüllt.', 'Returns the largest number that meets all conditions.'),
  SMALL: f('stat', 'Bereich | Rang', 'range | position', 'Gibt die kleinste, zweitkleinste oder eine weitere Zahl der Reihenfolge zurück.', 'Returns the smallest, second smallest or a later number in the order.'),
  LARGE: f('stat', 'Bereich | Rang', 'range | position', 'Gibt die größte, zweitgrößte oder eine weitere Zahl der Reihenfolge zurück.', 'Returns the largest, second largest or a later number in the order.'),
  RANK: f('stat', 'Zahl | Bereich | [Aufsteigend]', 'number | range | [ascending]', 'Gibt den Rang einer Zahl innerhalb eines Bereichs zurück.', 'Returns the rank of a number within a range.'),
  STDEV: f('stat', 'Zahl1 | [Zahl2] | …', 'number1 | [number2] | …', 'Berechnet die Standardabweichung einer Stichprobe.', 'Calculates the standard deviation of a sample.'),
  COUNT: f('stat', 'Wert1 | [Wert2] | …', 'value1 | [value2] | …', 'Zählt die Zellen mit Zahlen.', 'Counts the cells that contain numbers.'),
  COUNTA: f('stat', 'Wert1 | [Wert2] | …', 'value1 | [value2] | …', 'Zählt die Zellen mit Inhalt.', 'Counts the cells that are not empty.'),
  COUNTBLANK: f('stat', 'Bereich', 'range', 'Zählt die leeren Zellen.', 'Counts the empty cells.'),
  COUNTIF: f('stat', 'Bereich | Bedingung', 'range | criterion', 'Zählt die Zellen, die eine Bedingung erfüllen.', 'Counts the cells that meet a condition.'),
  COUNTIFS: f('stat', 'Bereich1 | Bedingung1 | …', 'range1 | criterion1 | …', 'Zählt die Zeilen, die mehrere Bedingungen erfüllen.', 'Counts the rows that meet several conditions.'),
  // Logik
  IF: f('logic', 'Bedingung | Dann | [Sonst]', 'condition | then | [otherwise]', 'Gibt je nach Bedingung den einen oder den anderen Wert zurück.', 'Returns one value or another, depending on a condition.'),
  IFS: f('logic', 'Bedingung1 | Wert1 | …', 'condition1 | value1 | …', 'Prüft mehrere Bedingungen der Reihe nach und gibt den Wert der ersten erfüllten zurück.', 'Checks several conditions in order and returns the value of the first one that is met.'),
  SWITCH: f('logic', 'Ausdruck | Wert1 | Ergebnis1 | … | [Sonst]', 'expression | value1 | result1 | … | [otherwise]', 'Vergleicht einen Wert mit einer Liste und gibt das zugehörige Ergebnis zurück.', 'Compares a value with a list and returns the matching result.'),
  IFERROR: f('logic', 'Wert | Ersatzwert', 'value | replacement', 'Gibt einen Ersatzwert zurück, wenn die Berechnung einen Fehler ergibt.', 'Returns a replacement if the calculation results in an error.'),
  IFNA: f('logic', 'Wert | Ersatzwert', 'value | replacement', 'Gibt einen Ersatzwert zurück, wenn eine Suche nichts findet.', 'Returns a replacement if a lookup finds nothing.'),
  AND: f('logic', 'Bedingung1 | [Bedingung2] | …', 'condition1 | [condition2] | …', 'Prüft, ob alle Bedingungen erfüllt sind.', 'Checks whether all conditions are met.'),
  OR: f('logic', 'Bedingung1 | [Bedingung2] | …', 'condition1 | [condition2] | …', 'Prüft, ob mindestens eine Bedingung erfüllt ist.', 'Checks whether at least one condition is met.'),
  NOT: f('logic', 'Bedingung', 'condition', 'Kehrt WAHR und FALSCH um.', 'Reverses TRUE and FALSE.'),
  ISBLANK: f('logic', 'Zelle', 'cell', 'Prüft, ob eine Zelle leer ist.', 'Checks whether a cell is empty.'),
  ISNUMBER: f('logic', 'Wert', 'value', 'Prüft, ob ein Wert eine Zahl ist.', 'Checks whether a value is a number.'),
  ISTEXT: f('logic', 'Wert', 'value', 'Prüft, ob ein Wert Text ist.', 'Checks whether a value is text.'),
  // Nachschlagen
  VLOOKUP: f('lookup', 'Suchwert | Bereich | Spalte | [Ungefähr]', 'lookup value | range | column | [approximate]', 'Sucht einen Wert in der ersten Spalte und gibt einen Wert aus derselben Zeile zurück.', 'Finds a value in the first column and returns a value from the same row.'),
  HLOOKUP: f('lookup', 'Suchwert | Bereich | Zeile | [Ungefähr]', 'lookup value | range | row | [approximate]', 'Sucht einen Wert in der ersten Zeile und gibt einen Wert aus derselben Spalte zurück.', 'Finds a value in the first row and returns a value from the same column.'),
  XLOOKUP: f('lookup', 'Suchwert | Suchbereich | Ergebnisbereich | [Ersatzwert]', 'lookup value | lookup range | result range | [replacement]', 'Sucht einen Wert in einem Bereich und gibt den zugehörigen Wert aus einem anderen Bereich zurück.', 'Finds a value in one range and returns the matching value from another range.'),
  INDEX: f('lookup', 'Bereich | Zeile | [Spalte]', 'range | row | [column]', 'Gibt den Wert an einer bestimmten Stelle eines Bereichs zurück.', 'Returns the value at a given position in a range.'),
  MATCH: f('lookup', 'Suchwert | Bereich | [Vergleichsart]', 'lookup value | range | [match type]', 'Gibt die Position eines Werts in einem Bereich zurück. Mit 0 wird genau gesucht.', 'Returns the position of a value in a range. Use 0 for an exact match.'),
  ROW: f('lookup', '[Bezug]', '[reference]', 'Gibt die Zeilennummer einer Zelle zurück.', 'Returns the row number of a cell.'),
  COLUMN: f('lookup', '[Bezug]', '[reference]', 'Gibt die Spaltennummer einer Zelle zurück.', 'Returns the column number of a cell.'),
  // Datum und Uhrzeit
  TODAY: f('date', '', '', 'Gibt das heutige Datum zurück.', "Returns today's date."),
  NOW: f('date', '', '', 'Gibt das aktuelle Datum mit Uhrzeit zurück.', 'Returns the current date and time.'),
  DATE: f('date', 'Jahr | Monat | Tag', 'year | month | day', 'Bildet aus Jahr, Monat und Tag ein Datum.', 'Creates a date from year, month and day.'),
  TIME: f('date', 'Stunde | Minute | Sekunde', 'hour | minute | second', 'Bildet aus Stunde, Minute und Sekunde eine Uhrzeit.', 'Creates a time from hour, minute and second.'),
  YEAR: f('date', 'Datum', 'date', 'Gibt das Jahr eines Datums zurück.', 'Returns the year of a date.'),
  MONTH: f('date', 'Datum', 'date', 'Gibt den Monat eines Datums als Zahl zurück.', 'Returns the month of a date as a number.'),
  DAY: f('date', 'Datum', 'date', 'Gibt den Tag des Monats zurück.', 'Returns the day of the month.'),
  HOUR: f('date', 'Uhrzeit', 'time', 'Gibt die Stunde einer Uhrzeit zurück.', 'Returns the hour of a time.'),
  MINUTE: f('date', 'Uhrzeit', 'time', 'Gibt die Minute einer Uhrzeit zurück.', 'Returns the minute of a time.'),
  SECOND: f('date', 'Uhrzeit', 'time', 'Gibt die Sekunde einer Uhrzeit zurück.', 'Returns the second of a time.'),
  WEEKDAY: f('date', 'Datum | [Zählweise]', 'date | [numbering]', 'Gibt den Wochentag als Zahl zurück. Mit der Zählweise 2 ist Montag die 1.', 'Returns the weekday as a number. With numbering 2, Monday is 1.'),
  ISOWEEKNUM: f('date', 'Datum', 'date', 'Gibt die Kalenderwoche zurück, wie sie in Deutschland üblich ist.', 'Returns the ISO week number, with weeks starting on Monday.'),
  WEEKNUM: f('date', 'Datum | [Zählweise]', 'date | [numbering]', 'Gibt die Woche des Jahres zurück, gezählt ab dem 1. Januar. Mit der Zählweise 21 entspricht sie der ISO-Kalenderwoche.', 'Returns the week of the year, counted from January 1. With numbering 21 it matches the ISO week number.'),
  DAYS: f('date', 'Ende | Anfang', 'end | start', 'Zählt die Tage zwischen zwei Daten.', 'Counts the days between two dates.'),
  DATEDIF: f('date', 'Anfang | Ende | Einheit', 'start | end | unit', 'Berechnet den Abstand zweier Daten in ganzen Jahren ("y"), Monaten ("m") oder Tagen ("d").', 'Calculates the time between two dates in full years ("y"), months ("m") or days ("d").'),
  NETWORKDAYS: f('date', 'Anfang | Ende | [Feiertage]', 'start | end | [holidays]', 'Zählt die Arbeitstage von Montag bis Freitag, auf Wunsch ohne Feiertage.', 'Counts the working days from Monday to Friday, optionally without holidays.'),
  WORKDAY: f('date', 'Anfang | Tage | [Feiertage]', 'start | days | [holidays]', 'Gibt das Datum zurück, das die angegebene Zahl von Arbeitstagen entfernt liegt.', 'Returns the date that is the given number of working days away.'),
  EDATE: f('date', 'Datum | Monate', 'date | months', 'Verschiebt ein Datum um ganze Monate.', 'Moves a date by whole months.'),
  EOMONTH: f('date', 'Datum | Monate', 'date | months', 'Gibt den letzten Tag des Monats zurück, auf Wunsch um Monate verschoben.', 'Returns the last day of the month, optionally moved by months.'),
  // Text
  CONCAT: f('text', 'Text1 | [Text2] | …', 'text1 | [text2] | …', 'Verbindet Texte und Bereiche zu einem Text.', 'Joins texts and ranges into one text.'),
  CONCATENATE: f('text', 'Text1 | [Text2] | …', 'text1 | [text2] | …', 'Verbindet mehrere Texte zu einem Text.', 'Joins several texts into one text.'),
  TEXTJOIN: f('text', 'Trennzeichen | Leere auslassen | Text1 | …', 'separator | skip empty | text1 | …', 'Verbindet Texte mit einem Trennzeichen, zum Beispiel einem Komma.', 'Joins texts with a separator, for example a comma.'),
  TEXT: f('text', 'Wert | Format', 'value | format', 'Wandelt eine Zahl oder ein Datum in formatierten Text um, zum Beispiel mit "TT.MM.JJJJ".', 'Converts a number or date into formatted text, for example with "dd/mm/yyyy".'),
  VALUE: f('text', 'Text', 'text', 'Wandelt Text in eine Zahl um.', 'Converts text into a number.'),
  LEFT: f('text', 'Text | [Anzahl]', 'text | [count]', 'Gibt die ersten Zeichen eines Textes zurück.', 'Returns the first characters of a text.'),
  RIGHT: f('text', 'Text | [Anzahl]', 'text | [count]', 'Gibt die letzten Zeichen eines Textes zurück.', 'Returns the last characters of a text.'),
  MID: f('text', 'Text | Beginn | Anzahl', 'text | start | count', 'Gibt einen Teil eines Textes zurück.', 'Returns part of a text.'),
  LEN: f('text', 'Text', 'text', 'Zählt die Zeichen eines Textes.', 'Counts the characters of a text.'),
  UPPER: f('text', 'Text', 'text', 'Wandelt Text in Großbuchstaben um.', 'Converts text to uppercase.'),
  LOWER: f('text', 'Text', 'text', 'Wandelt Text in Kleinbuchstaben um.', 'Converts text to lowercase.'),
  TRIM: f('text', 'Text', 'text', 'Entfernt überflüssige Leerzeichen.', 'Removes extra spaces.'),
  SUBSTITUTE: f('text', 'Text | Alt | Neu | [Vorkommen]', 'text | old | new | [occurrence]', 'Ersetzt einen Textteil durch einen anderen.', 'Replaces one piece of text with another.'),
  REPLACE: f('text', 'Text | Beginn | Anzahl | Neu', 'text | start | count | new', 'Ersetzt Zeichen ab einer bestimmten Stelle.', 'Replaces characters from a given position.'),
  FIND: f('text', 'Suchtext | Text | [Beginn]', 'search text | text | [start]', 'Gibt die Position eines Textteils zurück und beachtet Groß- und Kleinschreibung.', 'Returns the position of a piece of text and is case-sensitive.'),
  SEARCH: f('text', 'Suchtext | Text | [Beginn]', 'search text | text | [start]', 'Gibt die Position eines Textteils zurück, unabhängig von Groß- und Kleinschreibung. Die Platzhalter * und ? sind möglich.', 'Returns the position of a piece of text, regardless of case. The wildcards * and ? are supported.'),
  // Finanzen
  PMT: f('pay', 'Zins | Raten | Darlehen | [Restwert] | [Am Anfang]', 'rate | payments | loan | [remaining value] | [at start]', 'Berechnet die gleichbleibende Rate eines Kredits.', 'Calculates the constant payment for a loan.'),
  FV: f('pay', 'Zins | Raten | Rate | [Startwert] | [Am Anfang]', 'rate | payments | payment | [start value] | [at start]', 'Berechnet, wie hoch ein Guthaben nach allen Zahlungen mit Zinsen ist.', 'Calculates the balance after all payments, including interest.'),
  PV: f('pay', 'Zins | Raten | Rate | [Endwert] | [Am Anfang]', 'rate | payments | payment | [end value] | [at start]', 'Berechnet, welchen heutigen Wert künftige Zahlungen haben.', "Calculates today's value of future payments."),
  RATE: f('pay', 'Raten | Rate | Darlehen | [Endwert] | [Am Anfang] | [Schätzwert]', 'payments | payment | loan | [end value] | [at start] | [guess]', 'Berechnet den Zinssatz je Zeitraum.', 'Calculates the interest rate per period.'),
  NPER: f('pay', 'Zins | Rate | Darlehen | [Endwert] | [Am Anfang]', 'rate | payment | loan | [end value] | [at start]', 'Berechnet, wie viele Raten nötig sind.', 'Calculates how many payments are needed.'),
  ...MORE_HELP,
}
