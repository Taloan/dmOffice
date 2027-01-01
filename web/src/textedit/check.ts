// Formatprüfung: Welche Sprache wird wie geprüft, und die Prüfungen für CSV und YAML. JSON und XML stehen in json.ts und xml.ts.
// Geprüft wird immer nur der Text: Nichts aus der Datei wird ausgeführt, geladen oder als Seite gedeutet.
import type { LangId } from './kinds.ts'
import { checkJson, checkJsonLines, type Problem } from './json.ts'
import { checkXml } from './xml.ts'

export type { Problem }
/** Kennzeichnet Meldungstexte für web/tests/i18nComplete.test.ts */
const t = (s: string) => s
/** Mehr Meldungen zeigt die Liste nicht; bei so vielen stimmt meist etwas Grundsätzliches nicht */
export const MAX_PROBLEMS = 100

// ---------------- CSV ----------------

/** Trennzeichen aus der ersten Zeile: das häufigste außerhalb von Anführungszeichen; null, wenn keines vorkommt */
export function csvSeparator(text: string): string | null {
  const count: Record<string, number> = { ',': 0, ';': 0, '\t': 0, '|': 0 }
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') quoted = !quoted
    else if (c === '\n' && !quoted) break
    else if (!quoted && c in count) count[c]++
  }
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])
  return best[0][1] > 0 && best[0][1] > best[1][1] ? best[0][0] : null
}

/** CSV prüfen: Zeilen mit anderer Spaltenzahl als die Kopfzeile, offene Anführungszeichen. Ohne erkennbares Trennzeichen und wenn
 * mehr als ein Drittel der Zeilen abweicht, wird nichts gemeldet: Dann ist es eher keine Tabelle mit festen Spalten */
export function checkCsv(text: string): Problem[] {
  const sep = csvSeparator(text)
  if (!sep) return []
  const rows: { from: number; to: number; n: number }[] = []
  let from = 0, n = 1, i = 0
  const len = text.length
  while (i <= len) {
    // Ein Feld: in Anführungszeichen (mit "" für ein Anführungszeichen, auch über Zeilen) oder bis zum Trennzeichen
    if (text[i] === '"') {
      const open = i
      for (i++; ; i++) {
        if (i >= len) return [{ from: open, to: open + 1, severity: 'error', message: t('Das Anführungszeichen wird nicht geschlossen; alles danach zählt zu diesem einen Feld.') }]
        if (text[i] === '"') { if (text[i + 1] === '"') i++; else { i++; break } }
      }
    }
    while (i < len && text[i] !== sep && text[i] !== '\n') i++
    if (i < len && text[i] === sep) { n++; i++; continue }
    const to = i > from && text[i - 1] === '\r' ? i - 1 : i
    if (to > from) rows.push({ from, to, n })
    from = ++i; n = 1
  }
  if (rows.length < 2) return []
  const want = rows[0].n, off = rows.filter(r => r.n !== want)
  if (off.length * 3 > rows.length) return []
  return off.slice(0, MAX_PROBLEMS).map(r => ({ from: r.from, to: r.to, severity: 'warning' as const, message: r.n === 1 ? t('Diese Zeile hat 1 Spalte, die Kopfzeile hat {want}.') : t('Diese Zeile hat {n} Spalten, die Kopfzeile hat {want}.'), args: { n: r.n, want } }))
}

// ---------------- YAML ----------------

/** Der Teil des Syntaxbaums, den die Prüfung braucht (Paket @lezer/common, über @codemirror/lang-yaml) */
interface Node { name: string; from: number; to: number; parent: Node | null; type: { isError: boolean } }
interface Tree { iterate(o: { enter(n: Node): void | boolean }): void; resolveInner(pos: number, side: number): Node }
export interface YamlParser { parse(text: string): Tree }
const BLOCK = new Set(['BlockMapping', 'BlockSequence', 'Pair', 'Item', 'Document', 'Stream', 'Key'])

/** YAML prüfen mit dem Zerleger des Sprachpakets: Stellen, an denen der Aufbau nicht aufgeht, und Tabs als Einrückung.
 * Das findet nicht jeden Fehler (das Paket liest nachsichtig), meldet aber nichts, was keiner ist */
export function checkYaml(text: string, parser: YamlParser): Problem[] {
  const out: Problem[] = [], tree = parser.parse(text)
  const lineEnd = (at: number) => { const e = text.indexOf('\n', at); return e < 0 ? text.length : e }
  // Tabs am Zeilenanfang, wo Einrückung den Aufbau bestimmt (nicht in mehrzeiligen Werten und nicht in { } und [ ])
  for (let from = 0; from < text.length && out.length < MAX_PROBLEMS;) {
    const m = /^ *\t[ \t]*(?=[^ \t\r\n#])/.exec(text.slice(from, from + 200))
    if (m && BLOCK.has(tree.resolveInner(from + m[0].indexOf('\t'), 1).name))
      out.push({ from: from + m[0].indexOf('\t'), to: from + m[0].length, severity: 'error', message: t('Tabs sind in YAML zum Einrücken nicht erlaubt; eingerückt wird mit Leerzeichen.') })
    from = lineEnd(from) + 1
  }
  tree.iterate({
    enter(n) {
      if (!n.type.isError || out.length >= MAX_PROBLEMS) return
      // Die Stelle selbst ist oft leer: Dann gilt der Rest der Zeile, bei einem Zeilenende das letzte Zeichen davor
      const from = n.from >= text.length || text[n.from] === '\n' ? Math.max(0, n.from - 1) : n.from
      const to = n.to > from ? n.to : Math.max(from + 1, Math.min(lineEnd(from), from + 80))
      // Steht in der Zeile schon die Meldung zum Tab, ist das die Ursache
      const line = text.lastIndexOf('\n', from - 1) + 1
      if (!out.some(p => p.from <= from && from < p.to || p.from >= line && p.from <= lineEnd(line))) out.push({ from, to, severity: 'error', message: t('Hier geht der Aufbau nicht auf. Häufige Ursachen: falsche Einrückung, eine nicht geschlossene Klammer oder ein fehlendes Leerzeichen nach dem Doppelpunkt.') })
    },
  })
  return out.sort((a, b) => a.from - b.from)
}

// ---------------- Welche Sprache wie ----------------

/** Sprachen mit Formatprüfung */
export const CHECKED: LangId[] = ['json', 'jsonc', 'jsonl', 'xml', 'yaml', 'csv']
export const hasCheck = (id: LangId) => CHECKED.includes(id)

/** Text prüfen; yaml: der Zerleger des Sprachpakets. Läuft im eigenen Thread (checkWorker.ts): YAML mit 2 MB braucht mehrere Sekunden */
export function runCheck(id: LangId, x: string, yaml: YamlParser): Problem[] {
  switch (id) {
    case 'json': return checkJson(x, 'json')
    case 'jsonc': return checkJson(x, 'jsonc')
    case 'jsonl': return checkJsonLines(x, MAX_PROBLEMS)
    case 'xml': return checkXml(x)
    case 'csv': return checkCsv(x)
    case 'yaml': return checkYaml(x, yaml)
    default: return []
  }
}
