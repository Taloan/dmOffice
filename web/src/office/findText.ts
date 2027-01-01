// Wonach die Suchleiste sucht: der Suchtext mit seinen Optionen als Muster. Gemeinsam für die Office-Editoren, ohne Browser.

/** exact: Groß- und Kleinschreibung; word: nur ganze Wörter */
export interface Query { text: string; exact?: boolean; word?: boolean }
/** Steht im durchsuchten Text für Umbruch, Bild und Feld: ein Zeichen, das in keinem Text vorkommt */
export const GAP = '\u0000'

const quote = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), LETTER = '[\\p{L}\\p{N}\\p{M}_]'
/** Eigene Zeichen für dieselben Buchstaben: Kelvin, Ångström und Ohm */
const TWIN: Record<string, string> = { K: '\u212a', '\u00c5': '\u212b', '\u03a9': '\u2126' }
/** Umlaute und Akzente gibt es als ein Zeichen und als Buchstabe mit angehängtem Zeichen (Text aus macOS und PDF): Beides ist derselbe Buchstabe. „u“ allein ist darin nicht enthalten. */
export function pattern(q: Query): RegExp {
  const x = Array.from(q.text.normalize('NFC'), c => { const all = [...new Set([c, c.normalize('NFD'), TWIN[c] ?? c])].map(quote); return all.length > 1 ? `(?:${all.join('|')})` : all[0] }).join('')
  return new RegExp(q.word ? `(?<!${LETTER})${x}(?!${LETTER})` : `${x}(?![\\u0300-\\u036f])`, q.exact ? 'gu' : 'giu')
}
