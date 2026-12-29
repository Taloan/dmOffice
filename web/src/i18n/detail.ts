// Angaben vom Server, die in die Aktivitätsliste kommen („3 Ordner, 1.234 Fotos und Videos · angehalten“), sind deutsch.
// Übersetzt wird hier im Browser: erst der ganze Text, dann mit Zahlen als Platzhalter ({n}, {m} …), dann Muster mit
// wechselndem Text (Schlüssel mit Kontext „activity|“ und {s}/{t}/{step}), sonst Teil für Teil an „ · “, „ – “ und „, “.
// Schlüssel mit Kontext „activity|“ gehen vor: so heißt etwa „Ordner“ als Schritt des Mail-Abgleichs „folders“.
// Ohne Abhängigkeiten, damit die Tests es direkt laden können.

const Ctx = 'activity|'
const NumberRx = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g
const NumberNames = ['n', 'm', 'k', 'j']

/** Deutsche Zahl („1.234“, „1,5“) in englischer Schreibweise („1,234“, „1.5“). */
export function englishNumber(x: string): string {
  return x.replace(/[.,]/g, c => (c === '.' ? ',' : '.'))
}

interface Pattern { rx: RegExp; names: string[]; to: string; literal: number }
const patterns = new WeakMap<Record<string, string>, Pattern[]>()

/** Muster aus den Schlüsseln „activity|…“ mit Text-Platzhaltern; längste feste Teile zuerst (genauer). */
function patternsOf(dict: Record<string, string>): Pattern[] {
  let list = patterns.get(dict)
  if (list) return list
  list = []
  for (const [key, to] of Object.entries(dict)) {
    if (!key.startsWith(Ctx) || !/\{(s|t|step)\}/.test(key)) continue
    const de = key.slice(Ctx.length)
    const names: string[] = []
    let literal = 0
    const source = de.split(/(\{[a-z]+\})/).map(piece => {
      const m = /^\{([a-z]+)\}$/.exec(piece)
      if (!m) { literal += piece.length; return piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
      names.push(m[1])
      return NumberNames.includes(m[1]) ? '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:,\\d+)?)' : '(.+?)'
    }).join('')
    list.push({ rx: new RegExp('^' + source + '$'), names, to, literal })
  }
  list.sort((a, b) => b.literal - a.literal)
  patterns.set(dict, list)
  return list
}

function fill(to: string, values: Record<string, string>): string {
  return to.replace(/\{([a-z]+)\}/g, (all, name: string) => values[name] ?? all)
}

function lookup(dict: Record<string, string>, de: string): string | undefined {
  return dict[Ctx + de] ?? dict[de]
}

/** Zahlen als Platzhalter: „1.234 Fotos und Videos“ → „{n} Fotos und Videos“; undefined, wenn das Wörterbuch den Satz nicht kennt. */
export function translateNumbers(p: string, dict: Record<string, string>): string | undefined {
  const numbers = p.match(NumberRx) ?? []
  if (!numbers.length || numbers.length > NumberNames.length) return undefined
  let i = 0
  const to = lookup(dict, p.replace(NumberRx, () => `{${NumberNames[i++]}}`))
  return to == null ? undefined : fill(to, Object.fromEntries(numbers.map((x, j) => [NumberNames[j], englishNumber(x)])))
}

function part(dict: Record<string, string>, p: string, depth: number): string {
  const direct = lookup(dict, p)
  if (direct != null) return direct
  const numbered = translateNumbers(p, dict)
  if (numbered != null) return numbered
  // Muster mit wechselndem Text: Pfade und Namen bleiben, ein Schritt ({step}) wird übersetzt
  for (const pt of patternsOf(dict)) {
    const m = pt.rx.exec(p)
    if (!m) continue
    const values: Record<string, string> = {}
    pt.names.forEach((name, j) => {
      const v = m[j + 1]
      values[name] = NumberNames.includes(name) ? englishNumber(v) : name === 'step' ? part(dict, v, depth + 1) : v
    })
    return fill(pt.to, values)
  }
  if (depth > 3) return p
  // Zusammengesetztes Teil für Teil
  for (const sep of [' – ', ', ']) {
    if (!p.includes(sep)) continue
    const pieces = p.split(sep)
    const done = pieces.map(x => part(dict, x, depth + 1))
    if (done.some((x, j) => x !== pieces[j])) return done.join(sep)
  }
  return p
}

/** Angabe vom Server in der Sprache des Wörterbuchs; Unbekanntes bleibt, wie es ist. */
export function translateDetail(text: string, dict: Record<string, string>): string {
  if (!text) return text
  return text.split(' · ').map(p => part(dict, p, 0)).join(' · ')
}
