// Beim Schreiben einer Formel: In welcher Funktion und in welchem Argument steht die Schreibmarke? Dazu die Suche in der Funktionsauswahl.
import { functionName, type Lang } from './formula.ts'
import { FUNCTION_HELP, isRare } from './functionHelp.ts'

const names: Partial<Record<Lang, Map<string, string>>> = {}
/** Englischer Name zu einem Namen in der Sprache der Oberfläche */
export function englishName(local: string, lang: Lang): string | undefined {
  return (names[lang] ??= new Map(Object.keys(FUNCTION_HELP).map(en => [functionName(en, lang), en]))).get(local.toUpperCase())
}
/** fn: englischer Name; arg: Nummer des Arguments ab 0. null: nicht in einer bekannten Funktion. */
export function callAt(text: string, caret: number, lang: Lang): { fn: string; arg: number } | null {
  if (text[0] !== '=') return null
  const open: { fn?: string; arg: number }[] = [], sep = lang === 'de' ? ';' : ','
  for (let i = 1, word = ''; i < caret; i++) {
    const c = text[i]
    if (c === '"' || c === "'") { const e = text.indexOf(c, i + 1); if (e < 0 || e >= caret) break; i = e; word = ''; continue }
    if (c === '(') open.push({ fn: englishName(word, lang), arg: 0 })
    else if (c === ')') open.pop()
    else if (c === sep && open.length) open[open.length - 1].arg++
    word = /[\p{L}\p{N}._]/u.test(c) ? word + c : ''
  }
  for (let i = open.length - 1; i >= 0; i--) if (open[i].fn) return open[i] as { fn: string; arg: number }
  return null
}
/** Welches Argument der Liste gemeint ist; bei „…“ am Ende gehören alle weiteren dorthin */
export const argIndex = (args: string[], arg: number) => arg < args.length ? arg : args[args.length - 1] === '…' ? args.length - 1 : -1

/** Vorschläge zu einem angefangenen Namen: genaue Treffer und häufige Funktionen zuerst. Ergebnis: Namen in der Sprache der Oberfläche */
export const suggest = (start: string, lang: Lang, max = 8): string[] => {
  const w = start.toUpperCase()
  return Object.keys(FUNCTION_HELP).map(en => ({ name: functionName(en, lang), late: isRare(en) })).filter(x => x.name.startsWith(w))
    .sort((a, b) => Number(b.name === w) - Number(a.name === w) || Number(a.late) - Number(b.late) || a.name.localeCompare(b.name, lang)).slice(0, max).map(x => x.name)
}
/** Passende Funktionen: erst der Name, dann Erklärung und englischer Name; häufige vor seltenen */
export function findFunctions(query: string, lang: Lang): string[] {
  const w = query.trim().toLowerCase(), all = Object.keys(FUNCTION_HELP).map(en => ({ en, name: functionName(en, lang) })).sort((a, b) => Number(isRare(a.en)) - Number(isRare(b.en)) || a.name.localeCompare(b.name, lang))
  if (!w) return all.map(x => x.en)
  const score = (x: { en: string; name: string }) => { const n = x.name.toLowerCase(), h = FUNCTION_HELP[x.en]; return n.startsWith(w) ? 0 : n.includes(w) ? 1 : x.en.toLowerCase().includes(w) ? 2 : (h.text[lang] + ' ' + h.args[lang].join(' ')).toLowerCase().includes(w) ? 3 : 9 }
  return all.map(x => ({ ...x, n: score(x) })).filter(x => x.n < 9).sort((a, b) => a.n - b.n).map(x => x.en)
}
