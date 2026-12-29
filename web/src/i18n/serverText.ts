// Meldungen des Servers sind deutsch, übersetzt wird hier im Browser. Reihenfolge: ganze Meldung; Muster mit wechselnden
// Teilen aus en/servermessages.ts („Höchstens {a} Felder.“); fester Anfang („Adresse in An ungültig: xyz“); festes Ende
// („Einkauf: Version verworfen“); Name in Anführungszeichen („„{name}“ gibt es schon“).
// Ohne Abhängigkeiten, damit die Tests es direkt laden können.

interface Template { rx: RegExp; names: string[]; to: string; literal: number }
const compiled = new WeakMap<Record<string, string>, Template[]>()

/** Muster mit {a}, {b} …; mehr fester Text geht vor (genauer). */
function templatesOf(dict: Record<string, string>): Template[] {
  let list = compiled.get(dict)
  if (list) return list
  list = []
  for (const [de, to] of Object.entries(dict)) {
    const pieces = de.split(/\{([a-z]+)\}/)
    if (pieces.length < 3) continue
    const fixed = pieces.filter((_, i) => i % 2 === 0)
    list.push({
      rx: new RegExp('^' + fixed.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*?)') + '$', 's'),
      names: pieces.filter((_, i) => i % 2 === 1), to, literal: fixed.join('').length
    })
  }
  list.sort((a, b) => b.literal - a.literal)
  compiled.set(dict, list)
  return list
}

/** `en`: alle englischen Texte, `templates`: Wortliste, deren Einträge mit {…} als Muster gelten. */
export function translateServer(message: string, en: Record<string, string>, templates: Record<string, string>): string {
  if (en[message]) return en[message]
  for (const p of templatesOf(templates)) {
    const m = p.rx.exec(message)
    if (!m) continue
    // {error} ist selbst eine Meldung, {what} ein Wort des Servers („Lesen“), {browser} „Edge unter Windows“; Namen, Zahlen und Adressen bleiben, wie sie sind
    return p.to.replace(/\{([a-z]+)\}/g, (all, name: string) => {
      const i = p.names.indexOf(name)
      if (i < 0) return all
      const value = m[i + 1]
      return name === 'error' ? translateServer(value, en, templates) : name === 'what' ? en['server|' + value] ?? value
        : name === 'browser' ? value.replace('unbekannter Browser', 'unknown browser').replace(' unter ', ' on ') : value
    })
  }
  // Wechselnder Teil am Ende; ist er selbst ein bekannter Satz, wird er mit übersetzt
  const i = message.indexOf(': ')
  if (i > 0 && en[message.slice(0, i)]) {
    const rest = message.slice(i + 2)
    return en[message.slice(0, i)] + ': ' + (rest.endsWith('.') ? en[rest] ?? rest : rest)
  }
  // Wechselnder Teil vorn: "Einkauf: Version aus dmOffice verworfen, …" (Titel, Name)
  const j = message.lastIndexOf(': ')
  if (j > 0 && en[message.slice(j + 2)]) return translateServer(message.slice(0, j), en, templates) + ': ' + en[message.slice(j + 2)]
  // Name in Anführungszeichen: „Einkauf“ bleibt, wo es ist.
  const q = /„(.*)“/.exec(message)
  const named = q && en[message.replace(q[0], () => '„{name}“')]
  return q && named ? named.replace('{name}', () => q[1]) : message
}
